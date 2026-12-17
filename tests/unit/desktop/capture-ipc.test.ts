import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";

const electronMocks = vi.hoisted(() => ({
  getSources: vi.fn(),
  getMediaAccessStatus: vi.fn<(mediaType: string) => string | undefined>(),
}));

vi.mock("electron", () => ({
  desktopCapturer: {
    getSources: electronMocks.getSources,
  },
  systemPreferences: {
    getMediaAccessStatus: electronMocks.getMediaAccessStatus,
  },
}));

import { IPC_CHANNELS } from "../../../shared/constants/events";
import { registerCaptureIpc } from "../../../desktop/ipc/capture.ipc";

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

describe("capture IPC", () => {
  let ipcMain: IpcMain;
  let handlers: Map<string, (...args: any[]) => Promise<any>>;
  let cleanup: () => void;
  const sender = { sender: { isDestroyed: () => false } } as any;

  beforeEach(() => {
    vi.clearAllMocks();
    electronMocks.getSources.mockResolvedValue([
      { id: "screen:0:0", name: "Screen 1" },
      { id: "window:12:0", name: "Editor" },
      { id: "bogus", name: "Invalid" },
    ]);
    electronMocks.getMediaAccessStatus.mockReturnValue("not-determined");
    ({ ipcMain, handlers } = makeIpcMain());
    cleanup = registerCaptureIpc({ ipcMain });
  });

  it("registers and removes all capture channels", () => {
    for (const channel of [
      IPC_CHANNELS.CAPTURE_SOURCES_LIST,
      IPC_CHANNELS.CAPTURE_PERMISSION_STATUS,
      IPC_CHANNELS.CAPTURE_PERMISSION_REQUEST,
      IPC_CHANNELS.CAPTURE_START,
      IPC_CHANNELS.CAPTURE_STOP,
      IPC_CHANNELS.CAPTURE_STATUS,
    ]) {
      expect(handlers.has(channel), channel).toBe(true);
    }
    cleanup();
    expect(handlers.size).toBe(0);
  });

  it("lists only valid screen/window sources without thumbnails", async () => {
    const result = await handlers.get(IPC_CHANNELS.CAPTURE_SOURCES_LIST)!(sender);
    expect(result.success).toBe(true);
    expect(result.data.sources).toEqual([
      { id: "screen:0:0", name: "Screen 1", type: "screen" },
      { id: "window:12:0", name: "Editor", type: "window" },
    ]);
    expect(electronMocks.getSources).toHaveBeenCalledWith({
      types: ["screen", "window"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
  });

  it("reports the real OS screen permission state", async () => {
    const status = handlers.get(IPC_CHANNELS.CAPTURE_PERMISSION_STATUS)!;
    for (const [raw, expected] of [
      ["granted", "granted"],
      ["denied", "denied"],
      ["restricted", "denied"],
      ["not-determined", "prompt"],
      ["unknown", "unknown"],
      [undefined, "unknown"],
    ] as const) {
      electronMocks.getMediaAccessStatus.mockReturnValue(raw);
      const result = await status(sender);
      expect(result.success).toBe(true);
      expect(result.data.permission.screen, String(raw)).toBe(expected);
    }

    electronMocks.getMediaAccessStatus.mockImplementation(() => {
      throw new Error("not supported");
    });
    expect((await status(sender)).data.permission.screen).toBe("unknown");
  });

  it("triggers a user-initiated OS prompt on permission request and reads the result back", async () => {
    electronMocks.getMediaAccessStatus.mockReturnValue("denied");
    electronMocks.getSources.mockImplementationOnce(async () => {
      electronMocks.getMediaAccessStatus.mockReturnValue("granted");
      return [];
    });

    const result = await handlers.get(IPC_CHANNELS.CAPTURE_PERMISSION_REQUEST)!(sender);
    expect(result.success).toBe(true);
    expect(result.data.permission.screen).toBe("granted");
    expect(electronMocks.getSources).toHaveBeenCalledWith({
      types: ["screen"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
  });

  it("starts, reports, and stops a capture session for a valid source", async () => {
    const started = await handlers.get(IPC_CHANNELS.CAPTURE_START)!(sender, { sourceId: " window:12:0 " });
    expect(started.success).toBe(true);
    const sessionId = started.data.session.sessionId as string;
    expect(started.data.session.sourceId).toBe("window:12:0");

    const status = await handlers.get(IPC_CHANNELS.CAPTURE_STATUS)!(sender, { sessionId });
    expect(status.success).toBe(true);
    expect(status.data.session.active).toBe(true);

    const stopped = await handlers.get(IPC_CHANNELS.CAPTURE_STOP)!(sender, { sessionId });
    expect(stopped.success).toBe(true);
    expect(stopped.data.session.active).toBe(false);

    expect((await handlers.get(IPC_CHANNELS.CAPTURE_STATUS)!(sender, { sessionId })).success).toBe(false);
    expect((await handlers.get(IPC_CHANNELS.CAPTURE_STOP)!(sender, { sessionId })).success).toBe(false);
  });

  it("rejects invalid source IDs, denied permission, and missing session IDs", async () => {
    const start = handlers.get(IPC_CHANNELS.CAPTURE_START)!;
    for (const sourceId of [
      undefined,
      "",
      "   ",
      "arbitrary",
      "screen:",
      "screen:0 0",
      "screen:\u0000",
      "screen:" + "x".repeat(300),
      42,
    ]) {
      const result = await start(sender, { sourceId });
      expect(result.success, String(sourceId)).toBe(false);
    }

    electronMocks.getMediaAccessStatus.mockReturnValue("denied");
    const denied = await start(sender, { sourceId: "screen:0:0" });
    expect(denied.success).toBe(false);
    expect(String(denied.error.message)).toMatch(/denied/i);

    const status = handlers.get(IPC_CHANNELS.CAPTURE_STATUS)!;
    expect((await status(sender, {})).success).toBe(false);
    expect((await status(sender, { sessionId: 42 })).success).toBe(false);
    const stop = handlers.get(IPC_CHANNELS.CAPTURE_STOP)!;
    expect((await stop(sender, {})).success).toBe(false);
  });

  it("caps concurrent capture sessions", async () => {
    const start = handlers.get(IPC_CHANNELS.CAPTURE_START)!;
    for (let i = 0; i < 32; i += 1) {
      expect((await start(sender, { sourceId: `screen:${i}:0` })).success, String(i)).toBe(true);
    }
    const overflow = await start(sender, { sourceId: "screen:99:0" });
    expect(overflow.success).toBe(false);
    expect(String(overflow.error.message)).toMatch(/too many/i);
  });

  it("rejects destroyed senders", async () => {
    const destroyed = { sender: { isDestroyed: () => true } } as any;
    for (const channel of [
      IPC_CHANNELS.CAPTURE_SOURCES_LIST,
      IPC_CHANNELS.CAPTURE_PERMISSION_STATUS,
      IPC_CHANNELS.CAPTURE_PERMISSION_REQUEST,
      IPC_CHANNELS.CAPTURE_START,
      IPC_CHANNELS.CAPTURE_STOP,
      IPC_CHANNELS.CAPTURE_STATUS,
    ]) {
      const result = await handlers.get(channel)!(destroyed, { sourceId: "screen:0:0", sessionId: "s1" });
      expect(result.success, channel).toBe(false);
      expect(String(result.error.message), channel).toMatch(/sender is no longer available/);
    }
  });

  it("accepts an injected screen-permission reader", async () => {
    cleanup();
    const second = makeIpcMain();
    registerCaptureIpc({
      ipcMain: second.ipcMain,
      getScreenAccessStatus: () => "granted",
    });
    const result = await second.handlers.get(IPC_CHANNELS.CAPTURE_PERMISSION_STATUS)!(sender);
    expect(result.data.permission.screen).toBe("granted");
  });
});
