// ============================================================================
// FILE: desktop/vision/WindowsWinRtOcrAdapter.ts
//
// PURPOSE:
// Concrete local OCR adapter backed by the Windows built-in WinRT OCR engine
// (Windows.Media.Ocr). No cloud calls, no third-party downloads, no network.
//
// PRIVACY:
// - The frame bytes are written to a single ephemeral temp file inside the
//   per-request private directory, passed to PowerShell by environment
//   variable, and deleted synchronously in a finally block immediately after
//   recognition. Frames are never retained by this adapter.
// - The PowerShell script is supplied via -EncodedCommand; no user-controlled
//   strings are interpolated into command text.
//
// PLATFORM:
// - Windows only. Callers must treat unsupported platforms as "OCR
//   unavailable" and surface an honest message; nothing is simulated.
// ============================================================================

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type {
  OCRAdapter,
  OCRRequest,
  OCRResult,
  OCRTextBlock,
} from "../../core/vision/ocr/OCRTypes";

const WINRT_OCR_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await-WinRt($operation, $type) {
    $asTask = $asTaskGeneric.MakeGenericMethod($type)
    $netTask = $asTask.Invoke($null, @($operation))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}
$imagePath = $env:VEYRA_OCR_IMAGE_PATH
if ([string]::IsNullOrWhiteSpace($imagePath)) { throw 'OCR image path was not provided.' }
$file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imagePath)) ([Windows.Storage.StorageFile])
$stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -eq $engine) {
        $lang = [Windows.Globalization.Language]::new('en-US')
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    }
    if ($null -eq $engine) {
        throw 'No Windows OCR recognizer language is installed on this system.'
    }
    $result = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @()
    foreach ($line in $result.Lines) {
        $words = @()
        foreach ($word in $line.Words) {
            $rect = $word.BoundingRect
            $words += [pscustomobject]@{
                text = $word.Text
                x = [double]$rect.X
                y = [double]$rect.Y
                width = [double]$rect.Width
                height = [double]$rect.Height
            }
        }
        $lines += [pscustomobject]@{
            text = $line.Text
            words = $words
        }
    }
    $payload = [pscustomobject]@{
        text = ($result.Text)
        lines = $lines
        language = $engine.RecognizerLanguage.LanguageTag
        width = [double]$decoder.PixelWidth
        height = [double]$decoder.PixelHeight
    }
    $payload | ConvertTo-Json -Depth 8 -Compress
} finally {
    $stream.Dispose()
}
`;

const MAX_STDOUT_BYTES = 4 * 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export interface WindowsWinRtOcrAdapterOptions {
  readonly powershellPath?: string;
  readonly timeoutMs?: number;
  /** Test seam: override temp directory used for the ephemeral image file. */
  readonly tempRoot?: string;
}

interface WinRtLine {
  readonly text?: unknown;
  readonly words?: ReadonlyArray<{
    readonly text?: unknown;
    readonly x?: unknown;
    readonly y?: unknown;
    readonly width?: unknown;
    readonly height?: unknown;
  }>;
}

interface WinRtPayload {
  readonly text?: unknown;
  readonly lines?: readonly WinRtLine[];
  readonly language?: unknown;
  readonly width?: unknown;
  readonly height?: unknown;
}

function encodeCommand(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

function asFiniteNumber(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeStderr(value: string): string {
  const line = value
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(-2)
    .join(" ");
  return line.length > 300 ? `${line.slice(0, 300)}...` : line;
}

/**
 * True when the current platform can run the built-in Windows OCR engine.
 */
export function isWindowsWinRtOcrSupported(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32";
}

export class WindowsWinRtOcrAdapter implements OCRAdapter {
  private readonly powershellPath: string;

  private readonly timeoutMs: number;

  private readonly tempRoot: string;

  public constructor(options: WindowsWinRtOcrAdapterOptions = {}) {
    this.powershellPath = options.powershellPath ?? "powershell.exe";
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.tempRoot = options.tempRoot ?? os.tmpdir();
  }

  public async recognize(request: OCRRequest): Promise<OCRResult> {
    if (!(request.image instanceof Uint8Array) || request.image.byteLength === 0) {
      throw new Error("OCR image is required.");
    }
    if (request.image.byteLength > MAX_IMAGE_BYTES) {
      throw new Error("OCR image is too large.");
    }
    if (request.signal?.aborted) {
      const abortError = new Error("OCR cancelled.");
      abortError.name = "AbortError";
      throw abortError;
    }
    if (!isWindowsWinRtOcrSupported()) {
      throw new Error(
        "Local screen text recognition (Windows OCR) is only available on Windows.",
      );
    }

    const startedAt = Date.now();
    const directory = path.join(
      this.tempRoot,
      `veyra-ocr-${process.pid}-${randomBytes(8).toString("hex")}`,
    );
    const imagePath = path.join(directory, "frame.png");

    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(imagePath, request.image, { mode: 0o600 });

      const stdout = await this.runScript(imagePath, request.signal);
      const payload = this.parsePayload(stdout);
      const lines = Array.isArray(payload.lines) ? payload.lines : [];
      const blocks: OCRTextBlock[] = [];
      const textParts: string[] = [];

      lines.forEach((line, index) => {
        const lineText =
          typeof line?.text === "string" ? line.text.trim() : "";
        if (!lineText) return;
        textParts.push(lineText);
        const words: ReadonlyArray<{
          readonly text?: unknown;
          readonly x?: unknown;
          readonly y?: unknown;
          readonly width?: unknown;
          readonly height?: unknown;
        }> = Array.isArray(line.words) ? line.words : [];
        const boxes = words
          .filter((word) => typeof word?.text === "string")
          .map((word) => ({
            x: asFiniteNumber(word.x, 0),
            y: asFiniteNumber(word.y, 0),
            width: Math.max(0, asFiniteNumber(word.width, 0)),
            height: Math.max(0, asFiniteNumber(word.height, 0)),
          }));
        let boundingBox: OCRTextBlock["boundingBox"];
        if (boxes.length > 0) {
          const minX = Math.min(...boxes.map((box) => box.x));
          const minY = Math.min(...boxes.map((box) => box.y));
          const maxX = Math.max(...boxes.map((box) => box.x + box.width));
          const maxY = Math.max(...boxes.map((box) => box.y + box.height));
          boundingBox = {
            x: minX,
            y: minY,
            width: Math.max(0, maxX - minX),
            height: Math.max(0, maxY - minY),
          };
        }
        blocks.push({
          id: `line-${index}`,
          text: lineText,
          boundingBox,
          readingOrder: index,
        });
      });

      const payloadText = typeof payload.text === "string" ? payload.text.trim() : "";
      const text = (textParts.join("\n") || payloadText).trim();
      const language =
        typeof payload.language === "string" && payload.language.trim()
          ? payload.language.trim()
          : undefined;

      return {
        text,
        blocks,
        engine: "windows-winrt-ocr",
        language,
        durationMs: Date.now() - startedAt,
        metadata: {
          local: true,
          width: asFiniteNumber(payload.width, 0),
          height: asFiniteNumber(payload.height, 0),
        },
      };
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private parsePayload(stdout: string): WinRtPayload {
    const trimmed = stdout.replace(/^\uFEFF/, "").trim();
    if (!trimmed) {
      throw new Error("Windows OCR returned no output.");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Windows OCR returned an unreadable response.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Windows OCR returned an unexpected response.");
    }
    return parsed as WinRtPayload;
  }

  private runScript(imagePath: string, signal?: AbortSignal): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (signal?.aborted) {
        const abortError = new Error("OCR cancelled.");
        abortError.name = "AbortError";
        reject(abortError);
        return;
      }

      const child = spawn(
        this.powershellPath,
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-EncodedCommand",
          encodeCommand(WINRT_OCR_SCRIPT),
        ],
        {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            ...process.env,
            VEYRA_OCR_IMAGE_PATH: imagePath,
          },
        },
      );

      const stdoutChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrText = "";
      let settled = false;

      const finish = (error: Error | undefined, stdout = "") => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve(stdout);
      };

      const terminate = (error: Error) => {
        try {
          child.kill();
        } catch {
          // Process already exited.
        }
        finish(error);
      };

      const onAbort = () => {
        const abortError = new Error("OCR cancelled.");
        abortError.name = "AbortError";
        terminate(abortError);
      };

      const timer = setTimeout(() => {
        terminate(new Error("Windows OCR timed out."));
      }, this.timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
      signal?.addEventListener("abort", onAbort, { once: true });

      child.stdout?.on("data", (chunk: Buffer) => {
        stdoutBytes += chunk.byteLength;
        if (stdoutBytes > MAX_STDOUT_BYTES) {
          terminate(new Error("Windows OCR returned too much data."));
          return;
        }
        stdoutChunks.push(chunk);
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderrText.length < MAX_STDERR_BYTES) {
          stderrText += chunk.toString("utf8");
        }
      });

      child.on("error", (error) => {
        finish(
          new Error(
            `Windows OCR could not start: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          ),
        );
      });

      child.on("close", (code) => {
        const stdout = Buffer.concat(stdoutChunks).toString("utf8");
        if (code !== 0) {
          const detail = sanitizeStderr(stderrText);
          finish(
            new Error(
              detail
                ? `Windows OCR failed (${code}): ${detail}`
                : `Windows OCR failed with exit code ${code}.`,
            ),
          );
          return;
        }
        finish(undefined, stdout);
      });
    });
  }
}

export function createWindowsWinRtOcrAdapter(
  options?: WindowsWinRtOcrAdapterOptions,
): OCRAdapter | undefined {
  if (!isWindowsWinRtOcrSupported()) return undefined;
  return new WindowsWinRtOcrAdapter(options);
}
