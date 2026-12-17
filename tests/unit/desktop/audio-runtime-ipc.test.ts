import { describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";

import { IPC_CHANNELS } from "../../../shared/constants/events";
import { registerAudioRuntimeIpc } from "../../../desktop/ipc/audio-runtime.ipc";
import type { UnifiedInterviewRuntime } from "../../../core/interview/runtime/UnifiedInterviewRuntime";

function makeIpcMain() {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
  const ipcMain = {
    handle: vi.fn(
      (channel: string, handler: (...args: any[]) => Promise<unknown>) =>
        handlers.set(channel, handler),
    ),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  } as unknown as IpcMain;

  return { ipcMain, handlers };
}

describe("audio runtime IPC", () => {
  it("fails closed without a transcription adapter before starting capture", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    const createCaptureLifecycle = vi.fn();
    const cleanup = registerAudioRuntimeIpc({
      ipcMain,
      runtime: {} as UnifiedInterviewRuntime,
      getActiveProfileId: () => "profile-1",
      createCaptureLifecycle,
    });

    const sender = { sender: { isDestroyed: () => false } };
    const start = handlers.get(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_START);
    const result = (await start?.(sender, { sessionId: "session-1" })) as {
      readonly success: boolean;
      readonly error?: Error;
    };

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain(
      "no transcription provider is configured",
    );
    expect(createCaptureLifecycle).not.toHaveBeenCalled();

    cleanup();
  });

  it("disposes a failed bridge and allows a clean retry", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    let shouldFail = true;
    const lifecycle = {
      permission: "granted",
      isCapturing: false,
      isPaused: false,
      start: vi.fn(async () => {
        if (shouldFail) throw new Error("Microphone permission must be granted before capture starts.");
      }),
      stop: vi.fn(async () => {}),
      dispose: vi.fn(async () => {}),
      onChunk: vi.fn(() => () => {}),
      onError: vi.fn(() => () => {}),
    };
    const cleanup = registerAudioRuntimeIpc({
      ipcMain,
      runtime: {} as UnifiedInterviewRuntime,
      getActiveProfileId: () => "profile-1",
      createCaptureLifecycle: () => lifecycle as never,
      createTranscriptionAdapter: () => ({ requireConsent: () => false }) as never,
    });

    const sender = { sender: { isDestroyed: () => false } };
    const start = handlers.get(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_START);
    const stop = handlers.get(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_STOP);

    const failed = (await start?.(sender, { sessionId: "session-1" })) as {
      readonly success: boolean;
      readonly error?: Error;
    };
    expect(failed.success).toBe(false);
    expect(failed.error?.message).toContain("permission");
    expect(lifecycle.dispose).toHaveBeenCalledTimes(1);

    shouldFail = false;
    const retried = (await start?.(sender, { sessionId: "session-1" })) as {
      readonly success: boolean;
    };
    expect(retried.success).toBe(true);

    const stopped = (await stop?.(sender, { sessionId: "session-1" })) as {
      readonly success: boolean;
    };
    expect(stopped.success).toBe(true);
    expect(lifecycle.dispose).toHaveBeenCalledTimes(2);

    cleanup();
  });
});
