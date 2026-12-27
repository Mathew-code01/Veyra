import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../../shared/constants/events";
import { registerInterviewRuntimeIpc } from "../../../desktop/ipc/interview-runtime.ipc";

function makeIpcMain() {
  const handlers = new Map<string, any>();
  return {
    ipcMain: {
      handle: vi.fn((channel: string, handler: any) => handlers.set(channel, handler)),
      removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
    } as unknown as IpcMain,
    handlers,
  };
}

describe("runtime notes and deletion IPC", () => {
  let runtime: any;
  let handlers: Map<string, any>;
  let cleanup: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    const ipc = makeIpcMain();
    handlers = ipc.handlers;
    runtime = {
      getState: vi.fn(async () => ({
        sessionId: "s1",
        profileId: "p1",
        mode: "live",
        status: "active",
        turns: [],
        notes: "old",
      })),
      updateSessionNotes: vi.fn(async (_id: string, notes: string) => ({
        sessionId: "s1",
        profileId: "p1",
        mode: "live",
        status: "active",
        turns: [],
        notes: notes.trim(),
      })),
      deleteSession: vi.fn(async () => undefined),
    };
    cleanup = registerInterviewRuntimeIpc({
      runtime,
      getActiveProfileId: () => "p1",
      ipcMain: ipc.ipcMain,
    });
  });

  const sender = { sender: { isDestroyed: () => false } } as any;

  it("saves session notes and returns the normalized state", async () => {
    const result = await handlers.get(IPC_CHANNELS.RUNTIME_UPDATE_NOTES)!(sender, {
      sessionId: "s1",
      notes: "  mention caching  ",
    });
    expect(result.success).toBe(true);
    expect(runtime.updateSessionNotes).toHaveBeenCalledWith("s1", "  mention caching  ");
    expect(result.data.notes).toBe("mention caching");
    expect(result.data.sessionId).toBe("s1");
  });

  it("validates note length and type", async () => {
    const tooLong = await handlers.get(IPC_CHANNELS.RUNTIME_UPDATE_NOTES)!(sender, {
      sessionId: "s1",
      notes: "x".repeat(8001),
    });
    expect(tooLong.success).toBe(false);
    const notString = await handlers.get(IPC_CHANNELS.RUNTIME_UPDATE_NOTES)!(sender, {
      sessionId: "s1",
      notes: 42,
    });
    expect(notString.success).toBe(false);
    expect(runtime.updateSessionNotes).not.toHaveBeenCalled();
  });

  it("deletes an owned session and rejects another profile's session", async () => {
    const ok = await handlers.get(IPC_CHANNELS.RUNTIME_DELETE_SESSION)!(sender, { sessionId: "s1" });
    expect(ok.success).toBe(true);
    expect(runtime.deleteSession).toHaveBeenCalledWith("s1");

    runtime.getState.mockResolvedValueOnce({
      sessionId: "s2",
      profileId: "p2",
      mode: "live",
      status: "active",
      turns: [],
    });
    const denied = await handlers.get(IPC_CHANNELS.RUNTIME_DELETE_SESSION)!(sender, { sessionId: "s2" });
    expect(denied.success).toBe(false);
    expect(String(denied.error?.message)).toMatch(/profile/i);
    expect(runtime.deleteSession).toHaveBeenCalledTimes(1);
  });

  it("rejects destroyed senders and cleans up channels", async () => {
    const destroyed = { sender: { isDestroyed: () => true } } as any;
    const result = await handlers.get(IPC_CHANNELS.RUNTIME_UPDATE_NOTES)!(destroyed, {
      sessionId: "s1",
      notes: "x",
    });
    expect(result.success).toBe(false);
    cleanup();
    expect(handlers.has(IPC_CHANNELS.RUNTIME_UPDATE_NOTES)).toBe(false);
    expect(handlers.has(IPC_CHANNELS.RUNTIME_DELETE_SESSION)).toBe(false);
  });
});
