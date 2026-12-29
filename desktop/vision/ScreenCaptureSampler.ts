// ============================================================================
// FILE: desktop/vision/ScreenCaptureSampler.ts
//
// PURPOSE:
// Bounded, deduplicated screen/window sampling + OCR pipeline in the main
// process. Frames stay in memory for the duration of one OCR pass and are
// dropped immediately afterward; only compact status/OCR text events leave
// this module. No frames are written to disk by this pipeline.
//
// CPU/MEMORY GUARDS:
// - One capture+OCR pass at a time (next pass is scheduled only after the
//   previous one completes, with a configurable minimum interval).
// - Frames are downscaled by the capture source to bounded thumbnails.
// - SHA-256 frame hashes skip OCR for unchanged screens.
// - Unchanged/short/repeated OCR text is not re-submitted to the runtime.
// - Consecutive failures stop sampling and surface an honest error.
// - Pause/stop aborts any in-flight capture/OCR.
// ============================================================================

import { createHash } from "node:crypto";

import type { OCRService } from "../../core/vision/ocr/OCRService";

export type ScreenCaptureState =
  | "idle"
  | "capturing"
  | "paused"
  | "stopped"
  | "error";

export interface ScreenFrame {
  readonly data: Uint8Array;
  readonly mimeType?: string;
  readonly width?: number;
  readonly height?: number;
}

export interface ScreenCaptureFrameInfo {
  readonly hash: string;
  readonly changed: boolean;
  readonly capturedAt: number;
  readonly width?: number;
  readonly height?: number;
}

export interface ScreenCaptureOcrInfo {
  readonly text: string;
  readonly lineCount: number;
  readonly durationMs?: number;
  readonly engine?: string;
  readonly language?: string;
  readonly submitted: boolean;
}

export interface ScreenCaptureEvent {
  readonly type: "state" | "frame" | "ocr" | "error";
  readonly sessionId: string;
  readonly runtimeSessionId?: string;
  readonly state?: ScreenCaptureState;
  readonly message?: string;
  readonly frame?: ScreenCaptureFrameInfo;
  readonly ocr?: ScreenCaptureOcrInfo;
  readonly result?: unknown;
}

export interface ScreenCaptureStats {
  readonly state: ScreenCaptureState;
  readonly framesCaptured: number;
  readonly framesUnchanged: number;
  readonly ocrRuns: number;
  readonly ocrSkippedUnchanged: number;
  readonly ocrFailures: number;
  readonly lastFrameAt?: number;
  readonly lastOcrAt?: number;
  readonly lastTextLength?: number;
}

export interface ScreenCaptureSamplerOptions {
  readonly sessionId: string;
  readonly runtimeSessionId?: string;
  readonly sourceId: string;
  readonly ocrService: OCRService;
  readonly captureFrame: (options: {
    readonly sourceId: string;
    readonly maxWidth: number;
    readonly maxHeight: number;
    readonly signal: AbortSignal;
  }) => Promise<ScreenFrame | null>;
  readonly onSubmitText?: (text: string) => Promise<unknown> | unknown;
  readonly onEvent?: (event: ScreenCaptureEvent) => void;
  readonly intervalMs?: number;
  readonly maxWidth?: number;
  readonly maxHeight?: number;
  readonly minTextLength?: number;
  readonly maxConsecutiveFailures?: number;
  readonly now?: () => number;
}

export const DEFAULT_SCREEN_CAPTURE_INTERVAL_MS = 3_000;
const MIN_SCREEN_CAPTURE_INTERVAL_MS = 500;
const DEFAULT_MAX_WIDTH = 1280;
const DEFAULT_MAX_HEIGHT = 720;
const DEFAULT_MIN_TEXT_LENGTH = 8;
const DEFAULT_MAX_CONSECUTIVE_FAILURES = 3;

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" ||
      /aborted|cancelled|canceled/i.test(error.message))
  );
}

function normalizeOcrText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export class ScreenCaptureSampler {
  private readonly options: ScreenCaptureSamplerOptions;

  private readonly intervalMs: number;

  private readonly maxWidth: number;

  private readonly maxHeight: number;

  private readonly minTextLength: number;

  private readonly maxConsecutiveFailures: number;

  private readonly now: () => number;

  private _state: ScreenCaptureState = "idle";

  private timer: ReturnType<typeof setTimeout> | null = null;

  private inFlight: AbortController | null = null;

  private lastHash: string | undefined;

  private lastSubmittedText: string | undefined;

  private consecutiveFailures = 0;

  private framesCaptured = 0;

  private framesUnchanged = 0;

  private ocrRuns = 0;

  private ocrSkippedUnchanged = 0;

  private ocrFailures = 0;

  private lastFrameAt: number | undefined;

  private lastOcrAt: number | undefined;

  private lastTextLength: number | undefined;

  public constructor(options: ScreenCaptureSamplerOptions) {
    if (!options?.sessionId) {
      throw new Error("Screen capture sampler requires a sessionId.");
    }
    if (!options.sourceId) {
      throw new Error("Screen capture sampler requires a sourceId.");
    }
    if (!options.ocrService) {
      throw new Error("Screen capture sampler requires an OCR service.");
    }
    if (typeof options.captureFrame !== "function") {
      throw new Error("Screen capture sampler requires a frame source.");
    }
    this.options = options;
    const requestedInterval = options.intervalMs ?? DEFAULT_SCREEN_CAPTURE_INTERVAL_MS;
    this.intervalMs = Math.max(
      MIN_SCREEN_CAPTURE_INTERVAL_MS,
      Number.isFinite(requestedInterval) ? requestedInterval : DEFAULT_SCREEN_CAPTURE_INTERVAL_MS,
    );
    this.maxWidth =
      Number.isSafeInteger(options.maxWidth) && (options.maxWidth ?? 0) > 0
        ? (options.maxWidth as number)
        : DEFAULT_MAX_WIDTH;
    this.maxHeight =
      Number.isSafeInteger(options.maxHeight) && (options.maxHeight ?? 0) > 0
        ? (options.maxHeight as number)
        : DEFAULT_MAX_HEIGHT;
    const minText = options.minTextLength ?? DEFAULT_MIN_TEXT_LENGTH;
    this.minTextLength =
      Number.isSafeInteger(minText) && minText >= 0 ? minText : DEFAULT_MIN_TEXT_LENGTH;
    const maxFailures = options.maxConsecutiveFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES;
    this.maxConsecutiveFailures =
      Number.isSafeInteger(maxFailures) && maxFailures > 0
        ? maxFailures
        : DEFAULT_MAX_CONSECUTIVE_FAILURES;
    this.now = options.now ?? (() => Date.now());
  }

  public get state(): ScreenCaptureState {
    return this._state;
  }

  public getStats(): ScreenCaptureStats {
    return {
      state: this._state,
      framesCaptured: this.framesCaptured,
      framesUnchanged: this.framesUnchanged,
      ocrRuns: this.ocrRuns,
      ocrSkippedUnchanged: this.ocrSkippedUnchanged,
      ocrFailures: this.ocrFailures,
      lastFrameAt: this.lastFrameAt,
      lastOcrAt: this.lastOcrAt,
      lastTextLength: this.lastTextLength,
    };
  }

  private emit(event: Omit<ScreenCaptureEvent, "sessionId" | "runtimeSessionId">): void {
    try {
      this.options.onEvent?.({
        ...event,
        sessionId: this.options.sessionId,
        runtimeSessionId: this.options.runtimeSessionId,
      });
    } catch {
      // UI/renderer consumers must never break sampling.
    }
  }

  private setState(state: ScreenCaptureState, message?: string): void {
    this._state = state;
    this.emit({ type: "state", state, message });
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    if (this._state !== "capturing") return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, delayMs);
    if (typeof this.timer === "object" && "unref" in this.timer) {
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  /**
   * Begin sampling. The first frame is captured on the next timer tick; the
   * returned promise resolves once sampling has been scheduled.
   */
  public start(): void {
    if (this._state === "capturing" || this._state === "paused") return;
    this.consecutiveFailures = 0;
    this.lastHash = undefined;
    this.lastSubmittedText = undefined;
    this.setState("capturing", "Screen sampling started.");
    this.schedule(0);
  }

  public pause(): void {
    if (this._state !== "capturing") return;
    this.clearTimer();
    this.abortInFlight();
    this.setState("paused", "Screen sampling paused.");
  }

  public resume(): void {
    if (this._state !== "paused") return;
    this.consecutiveFailures = 0;
    this.setState("capturing", "Screen sampling resumed.");
    this.schedule(0);
  }

  public stop(): void {
    if (this._state === "idle" || this._state === "stopped") return;
    this.clearTimer();
    this.abortInFlight();
    this.setState("stopped", "Screen sampling stopped.");
  }

  public dispose(): void {
    this.clearTimer();
    this.abortInFlight();
    if (this._state !== "idle") {
      this._state = "stopped";
    }
  }

  private abortInFlight(): void {
    if (this.inFlight) {
      try {
        this.inFlight.abort();
      } catch {
        // Ignore abort failures.
      }
      this.inFlight = null;
    }
  }

  private fail(message: string, fatal: boolean): void {
    this.emit({ type: "error", message, state: fatal ? "error" : this._state });
    if (fatal) {
      this.clearTimer();
      this.abortInFlight();
      this.setState("error", message);
    }
  }

  private async tick(): Promise<void> {
    if (this._state !== "capturing") return;

    const controller = new AbortController();
    this.inFlight = controller;

    try {
      let frame: ScreenFrame | null;
      try {
        frame = await this.options.captureFrame({
          sourceId: this.options.sourceId,
          maxWidth: this.maxWidth,
          maxHeight: this.maxHeight,
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) return;
        this.consecutiveFailures += 1;
        const message = `Screen frame capture failed: ${errorMessage(
          error,
          "the capture source could not be read.",
        )}`;
        this.fail(
          message,
          this.consecutiveFailures >= this.maxConsecutiveFailures,
        );
        if (this._state === "capturing") this.schedule(this.intervalMs);
        return;
      }

      if (controller.signal.aborted || this._state !== "capturing") return;

      if (!frame || !(frame.data instanceof Uint8Array) || frame.data.byteLength === 0) {
        this.consecutiveFailures += 1;
        this.fail(
          "The selected screen or window is no longer available. Choose a source and start screen context again.",
          true,
        );
        return;
      }

      const capturedAt = this.now();
      const hash = createHash("sha256").update(frame.data).digest("hex");
      this.framesCaptured += 1;
      this.lastFrameAt = capturedAt;

      if (hash === this.lastHash) {
        this.framesUnchanged += 1;
        this.ocrSkippedUnchanged += 1;
        this.emit({
          type: "frame",
          frame: {
            hash,
            changed: false,
            capturedAt,
            width: frame.width,
            height: frame.height,
          },
        });
        this.schedule(this.intervalMs);
        return;
      }
      this.lastHash = hash;
      this.emit({
        type: "frame",
        frame: {
          hash,
          changed: true,
          capturedAt,
          width: frame.width,
          height: frame.height,
        },
      });

      this.ocrRuns += 1;
      let ocrText = "";
      let lineCount = 0;
      let durationMs: number | undefined;
      let engine: string | undefined;
      let language: string | undefined;

      try {
        const result = await this.options.ocrService.recognize({
          image: frame.data,
          mimeType: frame.mimeType ?? "image/png",
          width: frame.width,
          height: frame.height,
          signal: controller.signal,
          metadata: {
            sessionId: this.options.sessionId,
            sourceId: this.options.sourceId,
          },
        });
        ocrText = normalizeOcrText(result.text ?? "");
        lineCount = result.blocks?.length ?? 0;
        durationMs = result.durationMs;
        engine = result.engine;
        language = result.language;
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error) || this._state !== "capturing") {
          return;
        }
        this.ocrFailures += 1;
        this.consecutiveFailures += 1;
        this.fail(
          `Screen text recognition failed: ${errorMessage(
            error,
            "the OCR engine could not process the frame.",
          )}`,
          this.consecutiveFailures >= this.maxConsecutiveFailures,
        );
        if (this._state === "capturing") this.schedule(this.intervalMs);
        return;
      }

      if (controller.signal.aborted || this._state !== "capturing") return;

      this.consecutiveFailures = 0;
      this.lastOcrAt = this.now();
      this.lastTextLength = ocrText.length;

      let submitted = false;
      let result: unknown;
      if (
        ocrText.length >= this.minTextLength &&
        ocrText !== this.lastSubmittedText &&
        this.options.onSubmitText
      ) {
        this.lastSubmittedText = ocrText;
        submitted = true;
        try {
          result = await this.options.onSubmitText(ocrText);
        } catch (error) {
          if (controller.signal.aborted || this._state !== "capturing") return;
          submitted = false;
          // Clear so a later changed frame can retry the same text.
          this.lastSubmittedText = undefined;
          this.emit({
            type: "error",
            message: `Screen context could not be added to the interview session: ${errorMessage(
              error,
              "the session rejected the update.",
            )}`,
            state: this._state,
          });
        }
      }

      if (controller.signal.aborted || this._state !== "capturing") return;

      this.emit({
        type: "ocr",
        ocr: {
          text: ocrText,
          lineCount,
          durationMs,
          engine,
          language,
          submitted,
        },
        ...(result !== undefined ? { result } : {}),
      });

      this.schedule(this.intervalMs);
    } finally {
      if (this.inFlight === controller) {
        this.inFlight = null;
      }
    }
  }
}
