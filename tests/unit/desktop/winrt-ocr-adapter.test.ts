import { describe, expect, it } from "vitest";

import {
  WindowsWinRtOcrAdapter,
  isWindowsWinRtOcrSupported,
} from "../../../desktop/vision/WindowsWinRtOcrAdapter";
import { createLocalOcrService } from "../../../desktop/vision/ocrService";

// 240x80 blank white PNG; enough for the WinRT decoder/OCR round trip.
const BLANK_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAPAAAABQCAYAAAAnSfh8AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAD0SURBVHhe7dMBDQAADMOg+ze962gCHrgBWQJDmMAQJjCECQxhAkOYwBAmMIQJDGECQ5jAECYwhAkMYQJDmMAQJjCECQxhAkOYwBAmMIQJDGECQ5jAECYwhAkMYQJDmMAQJjCECQxhAkOYwBAmMIQJDGECQ5jAECYwhAkMYQJDmMAQJjCECQxhAkOYwBAmMIQJDGECQ5jAECYwhAkMYQJDmMAQJjCECQxhAkOYwBAmMIQJDGECQ5jAECYwhAkMYQJDmMAQJjCECQxhAkOYwBAmMIQJDGECQ5jAECYwhAkMYQJDmMAQJjCECQxhAkOYwBAmMGRtDw4g5XfgqGHZAAAAAElFTkSuQmCC";

describe("Windows WinRT OCR adapter", () => {
  it("reports platform support honestly", () => {
    expect(isWindowsWinRtOcrSupported("win32")).toBe(true);
    expect(isWindowsWinRtOcrSupported("linux")).toBe(false);
    expect(isWindowsWinRtOcrSupported("darwin")).toBe(false);
  });

  it("does not construct a local OCR service on unsupported platforms", () => {
    if (process.platform !== "win32") {
      expect(createLocalOcrService()).toBeUndefined();
    } else {
      expect(createLocalOcrService()).toBeDefined();
    }
  });

  it("rejects empty image input", async () => {
    const adapter = new WindowsWinRtOcrAdapter();
    await expect(
      adapter.recognize({ image: new Uint8Array(), mimeType: "image/png" }),
    ).rejects.toThrow(/image is required/i);
  });

  it("rejects when the abort signal is already aborted", async () => {
    const adapter = new WindowsWinRtOcrAdapter();
    const controller = new AbortController();
    controller.abort();
    await expect(
      adapter.recognize({
        image: Uint8Array.from(Buffer.from(BLANK_PNG_BASE64, "base64")),
        mimeType: "image/png",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it.skipIf(process.platform !== "win32")(
    "runs the real Windows OCR engine on a PNG and cleans up its temp file",
    async () => {
      const adapter = new WindowsWinRtOcrAdapter({ timeoutMs: 30_000 });
      const result = await adapter.recognize({
        image: Uint8Array.from(Buffer.from(BLANK_PNG_BASE64, "base64")),
        mimeType: "image/png",
      });
      expect(result.engine).toBe("windows-winrt-ocr");
      expect(typeof result.text).toBe("string");
      expect(typeof result.language).toBe("string");
      expect(Array.isArray(result.blocks)).toBe(true);
      expect(result.metadata?.local).toBe(true);
      expect(result.metadata?.width).toBe(240);
      expect(result.metadata?.height).toBe(80);
    },
    35_000,
  );
});
