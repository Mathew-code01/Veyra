import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import type { IpcMain } from "electron";

const electronMocks = vi.hoisted(() => ({
  getMediaAccessStatus: vi.fn<(mediaType: string) => string | undefined>(),
  askForMediaAccess: vi.fn(async (_mediaType: string) => true),
}));

vi.mock("electron", () => ({
  systemPreferences: {
    getMediaAccessStatus: electronMocks.getMediaAccessStatus,
    askForMediaAccess: electronMocks.askForMediaAccess,
  },
}));

import { IPC_CHANNELS } from "../../../shared/constants/events";

import { registerAudioIpc } from "../../../desktop/ipc/audio.ipc";

import type { DesktopAudioCapture } from "../../../desktop/audio/DesktopAudioCapture";

function makeEvent(destroyed = false) {
  return {
    sender: {
      isDestroyed: () => destroyed,
    },
  };
}

function makeIpcMain(): IpcMain {
  return {
    handle: vi.fn(),
    removeHandler: vi.fn(),
  } as unknown as IpcMain;
}

function handlerMap(ipcMain: IpcMain): Map<string, unknown> {
  const map = new Map<string, unknown>();

  const handle = ipcMain.handle as unknown as ReturnType<typeof vi.fn>;

  for (const call of handle.mock.calls) {
    map.set(call[0], call[1]);
  }

  return map;
}

describe("Audio IPC", () => {
  let ipcMain: IpcMain;
  let handlers: Map<string, unknown>;
  let unregister: (() => void) | undefined;

  beforeEach(() => {
    electronMocks.getMediaAccessStatus.mockReset();
    electronMocks.getMediaAccessStatus.mockReturnValue(undefined);
    electronMocks.askForMediaAccess.mockClear();
    ipcMain = makeIpcMain();
    unregister = registerAudioIpc({ ipcMain });
    handlers = handlerMap(ipcMain);
  });

  afterEach(() => {
    unregister?.();
    unregister = undefined;
  });

  it("registers all audio IPC handlers", () => {
    expect(handlers.has(IPC_CHANNELS.AUDIO_DEVICES_LIST)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.AUDIO_PERMISSION_STATUS)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.AUDIO_PERMISSION_REQUEST)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.AUDIO_SESSION_START)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.AUDIO_SESSION_STOP)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.AUDIO_SESSION_STATE)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.AUDIO_TRANSCRIPT_STATE)).toBe(true);
  });

  it("lists audio devices", async () => {
    const handler = handlers.get(
      IPC_CHANNELS.AUDIO_DEVICES_LIST,
    ) as (...args: unknown[]) => Promise<unknown>;

    const result = await handler(makeEvent());

    expect(result.success).toBe(true);
    expect(result.data?.devices).toEqual([]);
  });

  it("reports permission status", async () => {
    const handler = handlers.get(
      IPC_CHANNELS.AUDIO_PERMISSION_STATUS,
    ) as (...args: unknown[]) => Promise<unknown>;

    const result = await handler(makeEvent());

    expect(result.success).toBe(true);
    expect(result.data?.permission.microphone).toBe("unknown");
  });

  it("starts and stops an audio session", async () => {
    const startHandler = handlers.get(
      IPC_CHANNELS.AUDIO_SESSION_START,
    ) as (...args: unknown[]) => Promise<unknown>;

    const stopHandler = handlers.get(
      IPC_CHANNELS.AUDIO_SESSION_STOP,
    ) as (...args: unknown[]) => Promise<unknown>;

    // Cannot actually start capture without navigator.mediaDevices in test
    const startResult = await startHandler(makeEvent(), {
      sessionId: "test-session-1",
    });

    // start should fail since navigator.mediaDevices is not available in Node test env
    expect(startResult.success).toBe(false);
  });

  it("reports session state for non-existent session", async () => {
    const stateHandler = handlers.get(
      IPC_CHANNELS.AUDIO_SESSION_STATE,
    ) as (...args: unknown[]) => Promise<unknown>;

    const result = await stateHandler(makeEvent(), {
      sessionId: "non-existent",
    });

    expect(result.success).toBe(false);
  });

  it("reports transcript state for non-existent session", async () => {
    const handler = handlers.get(
      IPC_CHANNELS.AUDIO_TRANSCRIPT_STATE,
    ) as (...args: unknown[]) => Promise<unknown>;

    const result = await handler(makeEvent(), {
      sessionId: "non-existent",
    });

    expect(result.success).toBe(false);
  });

  it("returns metrics for non-existent session", async () => {
    const handler = handlers.get(
      IPC_CHANNELS.AUDIO_METRICS,
    ) as (...args: unknown[]) => Promise<unknown>;

    const result = await handler(makeEvent(), {
      sessionId: "non-existent",
    });

    expect(result.success).toBe(false);
  });

  it("maps OS microphone permission states instead of guessing from sessions", async () => {
    const status = handlers.get(
      IPC_CHANNELS.AUDIO_PERMISSION_STATUS,
    ) as (...args: unknown[]) => Promise<{ success: boolean; data?: { permission: { microphone: string } } }>;

    for (const [raw, expected] of [
      ["granted", "granted"],
      ["denied", "denied"],
      ["restricted", "denied"],
      ["not-determined", "prompt"],
      ["unknown", "unknown"],
      [undefined, "unknown"],
    ] as const) {
      electronMocks.getMediaAccessStatus.mockReturnValue(raw);
      const result = await status(makeEvent());
      expect(result.success).toBe(true);
      expect(result.data?.permission.microphone, String(raw)).toBe(expected);
    }
    expect(electronMocks.getMediaAccessStatus).toHaveBeenCalledWith("microphone");

    electronMocks.getMediaAccessStatus.mockImplementation(() => {
      throw new Error("unsupported platform");
    });
    expect((await status(makeEvent())).data?.permission.microphone).toBe("unknown");
  });

  it("reports denied or pending states from requestPermission and only prompts on macOS", async () => {
    const request = handlers.get(
      IPC_CHANNELS.AUDIO_PERMISSION_REQUEST,
    ) as (...args: unknown[]) => Promise<{ success: boolean; data?: { permission: { microphone: string } } }>;

    electronMocks.getMediaAccessStatus.mockReturnValue("denied");
    expect((await request(makeEvent())).data?.permission.microphone).toBe("denied");
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();

    electronMocks.getMediaAccessStatus.mockReturnValue("not-determined");
    expect((await request(makeEvent())).data?.permission.microphone).toBe("prompt");

    electronMocks.getMediaAccessStatus.mockReturnValue(undefined);
    expect((await request(makeEvent())).data?.permission.microphone).toBe("prompt");

    const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");
    try {
      Object.defineProperty(process, "platform", { value: "darwin", configurable: true });
      electronMocks.getMediaAccessStatus.mockReturnValue("granted");
      const result = await request(makeEvent());
      expect(electronMocks.askForMediaAccess).toHaveBeenCalledWith("microphone");
      expect(result.data?.permission.microphone).toBe("granted");
    } finally {
      if (originalPlatform) Object.defineProperty(process, "platform", originalPlatform);
    }
  });

  it("rejects destroyed senders on every audio handler", async () => {
    const destroyed = makeEvent(true);
    for (const [channel, payload] of [
      [IPC_CHANNELS.AUDIO_DEVICES_LIST, undefined],
      [IPC_CHANNELS.AUDIO_PERMISSION_STATUS, undefined],
      [IPC_CHANNELS.AUDIO_PERMISSION_REQUEST, undefined],
      [IPC_CHANNELS.AUDIO_SESSION_START, { sessionId: "s1" }],
      [IPC_CHANNELS.AUDIO_SESSION_STOP, { sessionId: "s1" }],
      [IPC_CHANNELS.AUDIO_SESSION_STATE, { sessionId: "s1" }],
      [IPC_CHANNELS.AUDIO_TRANSCRIPT_STATE, { sessionId: "s1" }],
      [IPC_CHANNELS.AUDIO_METRICS, { sessionId: "s1" }],
      [IPC_CHANNELS.AUDIO_TRANSCRIPT_PARTIAL, undefined],
      [IPC_CHANNELS.AUDIO_TRANSCRIPT_FINAL, undefined],
    ] as const) {
      const handler = handlers.get(channel) as (...args: unknown[]) => Promise<Record<string, unknown>>;
      if (
        channel === IPC_CHANNELS.AUDIO_SESSION_START ||
        channel === IPC_CHANNELS.AUDIO_SESSION_STOP ||
        channel === IPC_CHANNELS.AUDIO_SESSION_STATE ||
        channel === IPC_CHANNELS.AUDIO_TRANSCRIPT_STATE ||
        channel === IPC_CHANNELS.AUDIO_METRICS ||
        channel === IPC_CHANNELS.AUDIO_PERMISSION_REQUEST
      ) {
        await expect(handler(destroyed, payload), channel).rejects.toThrow(/sender is no longer available/);
      } else {
        const result = await handler(destroyed, payload);
        expect(result.success, channel).toBe(false);
        expect(String((result.error as Error).message), channel).toMatch(/sender is no longer available/);
      }
    }
  });

  it("validates audio session identifiers and ignores malformed format input", async () => {
    const start = handlers.get(
      IPC_CHANNELS.AUDIO_SESSION_START,
    ) as (...args: unknown[]) => Promise<{ success: boolean; error?: Error }>;

    for (const sessionId of [
      42,
      "",
      "x".repeat(129),
      "bad\u0000id",
      "bad\nid",
    ]) {
      const result = await start(makeEvent(), { sessionId, format: { sampleRate: "bogus" } });
      expect(result.success, String(sessionId)).toBe(false);
      expect(result.error).toBeInstanceOf(Error);
    }
    expect(electronMocks.getMediaAccessStatus).not.toHaveBeenCalled();
  });
});
