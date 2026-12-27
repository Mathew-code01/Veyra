// ============================================================================
// FILE: desktop/vision/desktopCaptureFrame.ts
//
// PURPOSE:
// Default main-process frame source for ScreenCaptureSampler. Uses Electron's
// desktopCapturer to fetch a bounded thumbnail of the explicitly selected
// screen/window source. Raw pixels never leave the main process.
// ============================================================================

import { desktopCapturer } from "electron";

import type { ScreenFrame } from "./ScreenCaptureSampler";

export async function captureDesktopSourceFrame(options: {
  readonly sourceId: string;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly signal?: AbortSignal;
}): Promise<ScreenFrame | null> {
  if (options.signal?.aborted) {
    const error = new Error("Screen capture cancelled.");
    error.name = "AbortError";
    throw error;
  }

  const sources = await desktopCapturer.getSources({
    types: ["screen", "window"],
    thumbnailSize: {
      width: options.maxWidth,
      height: options.maxHeight,
    },
    fetchWindowIcons: false,
  });

  if (options.signal?.aborted) {
    const error = new Error("Screen capture cancelled.");
    error.name = "AbortError";
    throw error;
  }

  const source = sources.find((candidate) => candidate.id === options.sourceId);
  if (!source) return null;
  const thumbnail = source.thumbnail;
  if (!thumbnail || (typeof thumbnail.isEmpty === "function" && thumbnail.isEmpty())) {
    return null;
  }
  const png = thumbnail.toPNG();
  if (!png || png.byteLength === 0) return null;
  const size =
    typeof thumbnail.getSize === "function" ? thumbnail.getSize() : { width: 0, height: 0 };

  return {
    data: new Uint8Array(png),
    mimeType: "image/png",
    width: size.width > 0 ? size.width : undefined,
    height: size.height > 0 ? size.height : undefined,
  };
}
