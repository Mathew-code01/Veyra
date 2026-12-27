import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OCRService } from "../../../core/vision/ocr/OCRService";
import type {
  OCRRequest,
  OCRResult,
} from "../../../core/vision/ocr/OCRTypes";
import {
  ScreenCaptureSampler,
  type ScreenCaptureEvent,
  type ScreenFrame,
} from "../../../desktop/vision/ScreenCaptureSampler";

function makeOcr(handler: (request: OCRRequest) => Promise<OCRResult> | OCRResult) {
  const calls: OCRRequest[] = [];
  const service = {
    recognize: vi.fn(async (request: OCRRequest) => {
      calls.push(request);
      return handler(request);
    }),
  } as unknown as OCRService;
  return { service, calls };
}

function makeFrame(text: string): ScreenFrame {
  return {
    data: new TextEncoder().encode(text),
    mimeType: "image/png",
    width: 320,
    height: 180,
  };
}

function okResult(text: string, lineCount = 1): OCRResult {
  return {
    text,
    blocks: Array.from({ length: lineCount }, (_, index) => ({
      id: `line-${index}`,
      text,
      readingOrder: index,
    })),
    engine: "fake-ocr",
    language: "en-US",
    durationMs: 3,
  };
}

async function flushTick(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await Promise.resolve();
  await Promise.resolve();
}

describe("ScreenCaptureSampler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("skips OCR when the frame hash is unchanged", async () => {
    const events: ScreenCaptureEvent[] = [];
    const { service } = makeOcr(() => okResult("Visible interview question text"));
    const onSubmit = vi.fn(async () => ({ ok: true }));
    let frame = makeFrame("frame-one");
    const sampler = new ScreenCaptureSampler({
      sessionId: "cap-1",
      runtimeSessionId: "rt-1",
      sourceId: "screen:0:0",
      ocrService: service,
      intervalMs: 500,
      captureFrame: async () => frame,
      onSubmitText: onSubmit,
      onEvent: (event) => events.push(event),
    });

    sampler.start();
    await flushTick();

    expect(service.recognize).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("Visible interview question text");

    await vi.advanceTimersByTimeAsync(500);
    await Promise.resolve();
    await Promise.resolve();

    // Same frame bytes: second capture happened, OCR was skipped.
    expect(service.recognize).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sampler.getStats().framesCaptured).toBe(2);
    expect(sampler.getStats().framesUnchanged).toBe(1);
    expect(sampler.getStats().ocrSkippedUnchanged).toBe(1);
    expect(events.some((event) => event.type === "frame" && event.frame?.changed === false)).toBe(true);

    sampler.stop();
  });

  it("submits changed OCR text once and skips repeated text even when pixels change", async () => {
    const { service } = makeOcr(() => okResult("Same recognized question"));
    const onSubmit = vi.fn(async () => ({ guidance: {} }));
    let frame = makeFrame("frame-one");
    const sampler = new ScreenCaptureSampler({
      sessionId: "cap-1",
      sourceId: "screen:0:0",
      ocrService: service,
      intervalMs: 500,
      captureFrame: async () => frame,
      onSubmitText: onSubmit,
    });

    sampler.start();
    await flushTick();
    expect(service.recognize).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    frame = makeFrame("frame-two");
    await vi.advanceTimersByTimeAsync(500);
    await Promise.resolve();
    await Promise.resolve();

    expect(service.recognize).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sampler.getStats().ocrRuns).toBe(2);

    frame = makeFrame("frame-three");
    service.recognize.mockResolvedValueOnce(okResult("Brand new question on screen"));
    await vi.advanceTimersByTimeAsync(500);
    await Promise.resolve();
    await Promise.resolve();

    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith("Brand new question on screen");
    sampler.stop();
  });

  it("does not submit empty or very short OCR text", async () => {
    const { service } = makeOcr(() => okResult("  hi  "));
    const onSubmit = vi.fn();
    const sampler = new ScreenCaptureSampler({
      sessionId: "cap-1",
      sourceId: "window:1:0",
      ocrService: service,
      intervalMs: 500,
      minTextLength: 8,
      captureFrame: async () => makeFrame("frame-one"),
      onSubmitText: onSubmit,
    });
    sampler.start();
    await flushTick();
    expect(service.recognize).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    sampler.stop();
  });

  it("pauses, resumes, and aborts in-flight work without leaking timers", async () => {
    const events: ScreenCaptureEvent[] = [];
    let resolveCapture: ((frame: ScreenFrame | null) => void) | undefined;
    const { service } = makeOcr(() => okResult("Visible interview question text"));
    const sampler = new ScreenCaptureSampler({
      sessionId: "cap-1",
      sourceId: "screen:0:0",
      ocrService: service,
      intervalMs: 500,
      captureFrame: () =>
        new Promise<ScreenFrame | null>((resolve) => {
          resolveCapture = resolve;
        }),
      onEvent: (event) => events.push(event),
    });

    sampler.start();
    expect(sampler.state).toBe("capturing");
    await vi.advanceTimersByTimeAsync(0);
    // captureFrame is in flight; pause aborts it.
    sampler.pause();
    expect(sampler.state).toBe("paused");
    resolveCapture?.(makeFrame("late-frame"));
    await Promise.resolve();
    await Promise.resolve();
    expect(service.recognize).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.recognize).not.toHaveBeenCalled();

    resolveCapture = undefined;
    sampler.resume();
    expect(sampler.state).toBe("capturing");
    await flushTick();
    // New capture requested after resume (still pending in test seam).
    expect(resolveCapture).toBeTypeOf("function");

    sampler.stop();
    expect(sampler.state).toBe("stopped");
    expect(events.some((event) => event.type === "state" && event.state === "stopped")).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.recognize).not.toHaveBeenCalled();
  });

  it("stops with an honest error when the source is no longer available", async () => {
    const events: ScreenCaptureEvent[] = [];
    const { service } = makeOcr(() => okResult("text"));
    const sampler = new ScreenCaptureSampler({
      sessionId: "cap-1",
      sourceId: "window:9:0",
      ocrService: service,
      intervalMs: 500,
      captureFrame: async () => null,
      onEvent: (event) => events.push(event),
    });

    sampler.start();
    await flushTick();

    expect(sampler.state).toBe("error");
    expect(service.recognize).not.toHaveBeenCalled();
    const error = events.find((event) => event.type === "error");
    expect(error?.message).toMatch(/no longer available/i);
    const state = events.find((event) => event.type === "state" && event.state === "error");
    expect(state?.message).toMatch(/no longer available/i);
  });

  it("stops after consecutive OCR failures instead of hammering a broken engine", async () => {
    const events: ScreenCaptureEvent[] = [];
    const { service } = makeOcr(() => {
      throw new Error("No Windows OCR recognizer language is installed on this system.");
    });
    let counter = 0;
    const sampler = new ScreenCaptureSampler({
      sessionId: "cap-1",
      sourceId: "screen:0:0",
      ocrService: service,
      intervalMs: 500,
      maxConsecutiveFailures: 2,
      captureFrame: async () => makeFrame(`frame-${counter++}`),
      onEvent: (event) => events.push(event),
    });

    sampler.start();
    await flushTick();
    expect(sampler.state).toBe("capturing");
    expect(events.filter((event) => event.type === "error")).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(500);
    await Promise.resolve();
    await Promise.resolve();

    expect(sampler.state).toBe("error");
    expect(service.recognize).toHaveBeenCalledTimes(2);
    expect(events.filter((event) => event.type === "error")).toHaveLength(2);
    expect(sampler.getStats().ocrFailures).toBe(2);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.recognize).toHaveBeenCalledTimes(2);
  });

  it("reports schema-level submission errors without pretending success", async () => {
    const events: ScreenCaptureEvent[] = [];
    const { service } = makeOcr(() => okResult("Visible interview question text"));
    const sampler = new ScreenCaptureSampler({
      sessionId: "cap-1",
      runtimeSessionId: "rt-1",
      sourceId: "screen:0:0",
      ocrService: service,
      intervalMs: 500,
      captureFrame: async () => makeFrame("frame-one"),
      onSubmitText: async () => {
        throw new Error("Session is not active.");
      },
      onEvent: (event) => events.push(event),
    });

    sampler.start();
    await flushTick();

    const error = events.find((event) => event.type === "error");
    expect(error?.message).toMatch(/Session is not active\./);
    const ocrEvent = events.find((event) => event.type === "ocr");
    expect(ocrEvent?.ocr?.submitted).toBe(false);
    sampler.stop();
  });
});
