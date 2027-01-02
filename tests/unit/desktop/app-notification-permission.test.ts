import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";

const electronMocks = vi.hoisted(() => ({
  isSupported: vi.fn(() => true),
  show: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    getVersion: () => "0.5.7",
    isPackaged: false,
  },
  Notification: class {
    public static isSupported = electronMocks.isSupported;
    public constructor(_options: unknown) {}
    public show = electronMocks.show;
  },
}));

import { registerAppIpc } from "../../../desktop/ipc/app.ipc";
import { IPC_CHANNELS } from "../../../shared/constants/events";

describe("app notification permission IPC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    electronMocks.isSupported.mockReturnValue(true);
  });

  it("reports permission as unknown instead of assuming Electron support means OS authorization", async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipcMain = {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
      removeHandler: (channel: string) => handlers.delete(channel),
    } as unknown as IpcMain;
    const cleanup = registerAppIpc(ipcMain);
    const event = { sender: { isDestroyed: () => false } };

    await expect(
      handlers.get(IPC_CHANNELS.APP_GET_NOTIFICATION_PERMISSION)!(event),
    ).resolves.toMatchObject({ success: true, data: { granted: false, state: "unknown" } });
    await expect(
      handlers.get(IPC_CHANNELS.APP_REQUEST_NOTIFICATION_PERMISSION)!(event),
    ).resolves.toMatchObject({
      success: false,
      data: { state: "unknown" },
      error: expect.stringMatching(/operating system controls/i),
    });

    electronMocks.isSupported.mockReturnValue(false);
    await expect(
      handlers.get(IPC_CHANNELS.APP_GET_NOTIFICATION_PERMISSION)!(event),
    ).resolves.toMatchObject({ success: true, data: { granted: false, state: "unknown" } });
    cleanup();
  });
});
