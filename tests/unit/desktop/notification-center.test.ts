import { describe, expect, it, vi } from "vitest";
import type { IpcMain, BrowserWindow } from "electron";

import { NotificationCenter, type NotificationCenterStore } from "../../../desktop/main/notificationCenter";
import { registerNotificationIpc } from "../../../desktop/ipc/notifications.ipc";
import { IPC_CHANNELS } from "../../../shared/constants/events";

function createStore(): NotificationCenterStore {
  const values = new Map<string, unknown>();
  return {
    get<T>(key: string, fallback: T): T {
      return values.has(key) ? (values.get(key) as T) : fallback;
    },
    set(key: string, value: unknown): void {
      values.set(key, value);
    },
  };
}

function createCenter(overrides: Partial<ConstructorParameters<typeof NotificationCenter>[0]> = {}) {
  const shown: Array<{ title: string; body: string; click: () => void }> = [];
  const onAction = vi.fn();
  const onChange = vi.fn();
  const windowState = { visible: false, minimized: false, focused: false };
  const window = {
    isDestroyed: () => false,
    isVisible: () => windowState.visible,
    isMinimized: () => windowState.minimized,
    isFocused: () => windowState.focused,
    webContents: { send: vi.fn() },
  };
  const center = new NotificationCenter({
    store: createStore(),
    getWindow: () => window,
    isDesktopNotificationSupported: () => true,
    showDesktopNotification: (title, body, click) => shown.push({ title, body, click }),
    onChange,
    onAction,
    createId: () => "notification-id",
    now: () => new Date("2026-06-01T12:00:00.000Z"),
    ...overrides,
  });
  return { center, onAction, onChange, shown, windowState };
}

describe("NotificationCenter", () => {
  it("persists update history and suppresses duplicate versions", () => {
    const { center, shown } = createCenter();

    const first = center.publishUpdateReady("0.5.8");
    const duplicate = center.publishUpdateReady("0.5.8");

    expect(first?.id).toBe("notification-id");
    expect(duplicate?.id).toBe(first?.id);
    expect(center.getSnapshot()).toMatchObject({
      unreadCount: 1,
      notifications: [{ title: "VEYRA update downloaded", action: "updates" }],
    });
    expect(shown).toHaveLength(1);
  });

  it("sends desktop alerts when the window is hidden but not when it is foregrounded", () => {
    const { center, shown, windowState } = createCenter();

    center.publishUpdateReady("0.5.8");
    windowState.visible = true;
    windowState.focused = true;
    center.publishUpdateReady("0.5.9");

    expect(shown).toHaveLength(1);
  });

  it("does not send native notifications when unsupported or disabled", () => {
    const unsupported = createCenter({ isDesktopNotificationSupported: () => false });
    unsupported.center.publishUpdateReady("0.5.8");
    expect(unsupported.shown).toHaveLength(0);

    const disabled = createCenter();
    disabled.center.setPreferences({ desktopEnabled: false, updateNotifications: true });
    disabled.center.publishUpdateReady("0.5.8");
    expect(disabled.shown).toHaveLength(0);
  });

  it("dispatches notification actions and retains dismissed items in history", () => {
    const { center, onAction } = createCenter();
    const notification = center.publishUpdateReady("0.5.8");
    expect(notification).toBeDefined();

    expect(center.open(notification!.id)).toBe(true);
    expect(onAction).toHaveBeenCalledWith(notification!.id, "updates");
    expect(center.dismiss(notification!.id)).toBe(true);
    expect(center.getSnapshot().notifications[0]).toMatchObject({ dismissed: true, read: true });
    expect(center.open(notification!.id)).toBe(false);
  });

  it("respects the update-alert preference without discarding notification history", () => {
    const { center, shown } = createCenter();

    center.setPreferences({ desktopEnabled: true, updateNotifications: false });
    expect(center.publishUpdateReady("0.5.8")).toBeDefined();
    expect(center.getSnapshot().notifications).toHaveLength(1);
    expect(shown).toHaveLength(0);
  });

  it("keeps background update failures actionable and suppresses repeated alerts per version and stage", () => {
    const { center, shown } = createCenter();

    center.publishUpdateFailure("0.5.8", "download", "Check your internet connection and try again.");
    center.publishUpdateFailure("0.5.8", "download", "The update download was interrupted.");

    expect(center.getSnapshot()).toMatchObject({
      unreadCount: 1,
      notifications: [{
        title: "VEYRA couldn't download the update",
        body: "Check your internet connection and try again.",
        action: "updates",
      }],
    });
    expect(shown).toHaveLength(1);
  });
});

describe("notification IPC", () => {
  it("validates renderer sender and input before changing preferences", async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipcMain = {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
      removeHandler: (channel: string) => handlers.delete(channel),
    } as unknown as IpcMain;
    const window = {
      isDestroyed: () => false,
      webContents: { id: 12 },
    } as unknown as BrowserWindow;
    const center = createCenter().center;
    const cleanup = registerNotificationIpc({
      ipcMain,
      mainWindow: () => window,
      notificationCenter: center,
    });
    const event = {
      sender: { id: 12, isDestroyed: () => false, mainFrame: {} },
      senderFrame: undefined,
    };

    const invalid = handlers.get(IPC_CHANNELS.NOTIFICATIONS_SET_PREFERENCES)!(event, {
      desktopEnabled: true,
      updateNotifications: true,
      unexpected: true,
    });
    expect(invalid).toMatchObject({ success: false });

    expect(() =>
      handlers.get(IPC_CHANNELS.NOTIFICATIONS_GET_STATE)!({
        ...event,
        sender: { ...event.sender, id: 99 },
      }),
    ).toThrow(/untrusted sender/i);
    cleanup();
    expect(handlers.size).toBe(0);
  });
});
