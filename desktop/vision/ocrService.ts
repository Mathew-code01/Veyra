// ============================================================================
// FILE: desktop/vision/ocrService.ts
//
// PURPOSE:
// Construct the local OCR boundary from the platform's real OCR engine.
// Returns undefined on platforms without a supported OCR engine so callers
// can surface an honest "unavailable" state instead of fabricating text.
// ============================================================================

import { OCRService } from "../../core/vision/ocr/OCRService";

import {
  createWindowsWinRtOcrAdapter,
  isWindowsWinRtOcrSupported,
} from "./WindowsWinRtOcrAdapter";

export function createLocalOcrService(): OCRService | undefined {
  if (!isWindowsWinRtOcrSupported()) return undefined;
  const adapter = createWindowsWinRtOcrAdapter();
  if (!adapter) return undefined;
  return new OCRService({
    adapter,
    maxImageBytes: 15 * 1024 * 1024,
    supportedMimeTypes: ["image/png", "image/jpeg"],
  });
}
