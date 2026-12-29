import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";

const electronMocks = vi.hoisted(() => ({
  getSources: vi.fn(),
  getMediaAccessStatus: vi.fn<() => string | undefined>(),
}));

vi.mock("electron", () => ({
  desktopCapturer: { getSources: electronMocks.getSources },
  systemPreferences: { getMediaAccessStatus: electronMocks.getMediaAccessStatus },
}));

import { IPC_CHANNELS } from "../../../shared/constants/events";
import { registerCaptureIpc } from "../../../desktop/ipc/capture.ipc";
import type { OCRService } from "../../../core/vision/ocr/OCRService";
import type { UnifiedInterviewRuntime } from "../../../core/interview/runtime/UnifiedInterviewRuntime";
import type { ScreenCaptureEvent } from "../../../desktop/vision/ScreenCaptureSampler";

function makeIpcMain() {
  const handlers = new Map<string, (...args: any[]) => Promise<any>>();
  const ipcMain = {
    handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
      handlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  } as unknown as IpcMain;
  return { ipcMain, handlers };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeOcr(text = "Explain how a hash table resolves collisions.") {
  return {
    recognize: vi.fn(async () => ({
      text,
      blocks: [{ id: "line-0", text, readingOrder: 0 }],
      engine: "fake-ocr",
      language: "en-US",
      durationMs: 2,
    })),
  } as unknown as OCRService;
}

const activeState = {
  sessionId: "rt-1",
  profileId: "profile-1",
  mode: "live",
  status: "active",
  turns: [],
};

describe("capture IPC runtime integration", () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    electronMocks.getSources.mockResolvedValue([]);
    electronMocks.getMediaAccessStatus.mockReturnValue("granted");
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  function setup(overrides: {
    state?: any;
    profileId?: string;
    withOcr?: boolean;
    profile?: string;
  } = {}) {
    const { ipcMain, handlers } = makeIpcMain();
    const events: ScreenCaptureEvent[] = [];
    let frameCounter = 0;
    const captureFrame = vi.fn(async () => ({
      data: new TextEncoder().encode(`frame-${frameCounter++}`),
      mimeType: "image/png",
      width: 320,
      height: 180,
    }));
    const processQuestion = vi.fn(async (input: any) => ({
      sessionId: input.sessionId,
      source: input.source,
      questionText: input.text,
      guidance: { headline: "Clarify the collision strategy." },
    }));
    const getState = vi.fn(async () => overrides.state ?? activeState);
    const runtime = {
      getState,
      processQuestion,
    } as unknown as UnifiedInterviewRuntime;
    const ocrService = makeOcr();
    const options: Parameters<typeof registerCaptureIpc>[0] = {
      ipcMain,
      runtime,
      getActiveProfileId: () => overrides.profile ?? "profile-1",
      captureFrame,
      broadcastEvent: (event) => events.push(event),
      ...(overrides.withOcr === false
        ? { createOcrService: () => undefined }
        : { ocrService }),
    };
    cleanup = registerCaptureIpc(options);
    const sender = { sender: { isDestroyed: () => false } } as any;
    return { handlers, events, captureFrame, processQuestion, getState, ocrService, sender };
  }

  it("binds a runtime-owned active session to real OCR and submits screen_context", async () => {
    const ctx = setup();
    const started = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_START)!(ctx.sender, {
      sourceId: "screen:0:0",
      runtimeSessionId: "rt-1",
    });
    expect(started.success).toBe(true);
    expect(started.data.session.sampling).toBe(true);
    expect(started.data.session.runtimeSessionId).toBe("rt-1");

    await wait(40);

    expect(ctx.captureFrame).toHaveBeenCalledTimes(1);
    expect(ctx.ocrService.recognize).toHaveBeenCalledTimes(1);
    expect(ctx.processQuestion).toHaveBeenCalledTimes(1);
    expect(ctx.processQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "rt-1",
        text: "Explain how a hash table resolves collisions.",
        source: "screen_context",
        generateAI: false,
      }),
    );

    const ocrEvent = ctx.events.find((event) => event.type === "ocr");
    expect(ocrEvent?.sessionId).toBe(started.data.session.sessionId);
    expect(ocrEvent?.runtimeSessionId).toBe("rt-1");
    expect(ocrEvent?.ocr?.submitted).toBe(true);
    expect(ocrEvent?.result).toMatchObject({
      guidance: { headline: "Clarify the collision strategy." },
    });

    // Pause/resume/stop are reflected in status.
    const sessionId = started.data.session.sessionId;
    const paused = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_PAUSE)!(ctx.sender, { sessionId });
    expect(paused.success).toBe(true);
    expect(paused.data.session.paused).toBe(true);
    expect(paused.data.session.stats.state).toBe("paused");

    const resumed = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_RESUME)!(ctx.sender, { sessionId });
    expect(resumed.success).toBe(true);
    expect(resumed.data.session.paused).toBe(false);

    const stopped = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_STOP)!(ctx.sender, { sessionId });
    expect(stopped.success).toBe(true);
    expect(stopped.data.session.active).toBe(false);
    expect(stopped.data.session.paused).toBe(false);

    const callsAfterStop = ctx.captureFrame.mock.calls.length;
    await wait(80);
    expect(ctx.captureFrame.mock.calls.length).toBe(callsAfterStop);
    expect((await ctx.handlers.get(IPC_CHANNELS.CAPTURE_STATUS)!(ctx.sender, { sessionId })).success).toBe(false);
  });

  it("rejects sessions not owned by the active profile", async () => {
    const ctx = setup({ profile: "profile-2" });
    const result = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_START)!(ctx.sender, {
      sourceId: "screen:0:0",
      runtimeSessionId: "rt-1",
    });
    expect(result.success).toBe(false);
    expect(String(result.error.message)).toMatch(/does not belong/i);
    expect(ctx.captureFrame).not.toHaveBeenCalled();
  });

  it("rejects inactive runtime sessions", async () => {
    const ctx = setup({ state: { ...activeState, status: "paused" } });
    const result = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_START)!(ctx.sender, {
      sourceId: "screen:0:0",
      runtimeSessionId: "rt-1",
    });
    expect(result.success).toBe(false);
    expect(String(result.error.message)).toMatch(/start the interview session/i);
  });

  it("reports OCR unavailable when no local OCR engine exists", async () => {
    const ctx = setup({ withOcr: false });
    const result = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_START)!(ctx.sender, {
      sourceId: "screen:0:0",
      runtimeSessionId: "rt-1",
    });
    expect(result.success).toBe(false);
    expect(String(result.error.message)).toMatch(/unavailable/i);
    expect(ctx.captureFrame).not.toHaveBeenCalled();
  });

  it("rejects invalid runtimeSessionId and missing runtime", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    cleanup = registerCaptureIpc({ ipcMain, ocrService: makeOcr() });
    const sender = { sender: { isDestroyed: () => false } } as any;
    for (const runtimeSessionId of [42, "", "bad\nid", "x".repeat(200)]) {
      const result = await handlers.get(IPC_CHANNELS.CAPTURE_START)!(sender, {
        sourceId: "screen:0:0",
        runtimeSessionId,
      });
      expect(result.success, String(runtimeSessionId)).toBe(false);
    }
    const validId = await handlers.get(IPC_CHANNELS.CAPTURE_START)!(sender, {
      sourceId: "screen:0:0",
      runtimeSessionId: "rt-1",
    });
    expect(validId.success).toBe(false);
    expect(String(validId.error.message)).toMatch(/runtime/i);
  });

  it("emits honest error state when the selected source disappears", async () => {
    const ctx = setup();
    // Re-register with a frame source that cannot find the window.
    cleanup?.();
    const { ipcMain, handlers } = makeIpcMain();
    const events: ScreenCaptureEvent[] = [];
    cleanup = registerCaptureIpc({
      ipcMain,
      runtime: {
        getState: async () => activeState,
        processQuestion: vi.fn(),
      } as unknown as UnifiedInterviewRuntime,
      getActiveProfileId: () => "profile-1",
      ocrService: makeOcr(),
      captureFrame: async () => null,
      broadcastEvent: (event) => events.push(event),
    });
    const sender = { sender: { isDestroyed: () => false } } as any;
    const started = await handlers.get(IPC_CHANNELS.CAPTURE_START)!(sender, {
      sourceId: "window:12:0",
      runtimeSessionId: "rt-1",
    });
    expect(started.success).toBe(true);
    await wait(40);
    const error = events.find((event) => event.type === "error");
    expect(error?.message).toMatch(/no longer available/i);
    const state = events.find((event) => event.type === "state" && event.state === "error");
    expect(state).toBeDefined();
    const sessionId = started.data.session.sessionId;
    const status = await handlers.get(IPC_CHANNELS.CAPTURE_STATUS)!(sender, { sessionId });
    expect(status.success).toBe(true);
    expect(status.data.session.active).toBe(false);
    expect(status.data.session.state).toBe("error");
  });

  it("does not run sampling for legacy sessions without runtimeSessionId", async () => {
    const ctx = setup();
    const started = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_START)!(ctx.sender, {
      sourceId: "screen:0:0",
    });
    expect(started.success).toBe(true);
    expect(started.data.session.sampling).toBe(false);
    await wait(30);
    expect(ctx.captureFrame).not.toHaveBeenCalled();
    expect(ctx.ocrService.recognize).not.toHaveBeenCalled();
    const sessionId = started.data.session.sessionId;
    const paused = await ctx.handlers.get(IPC_CHANNELS.CAPTURE_PAUSE)!(ctx.sender, { sessionId });
    expect(paused.success).toBe(false);
    expect(String(paused.error.message)).toMatch(/sampling is not active/i);
  });
});
