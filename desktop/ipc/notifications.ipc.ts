import type { IpcMain, IpcMainInvokeEvent, BrowserWindow } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";
import type { DesktopNotificationPreferences } from "../../shared/types/notifications";
import type { NotificationCenter } from "../main/notificationCenter";

export interface RegisterNotificationIpcOptions {
  readonly ipcMain: IpcMain;
  readonly mainWindow: () => BrowserWindow | null;
  readonly notificationCenter: NotificationCenter;
}

function assertValidIpcSender(
  event: IpcMainInvokeEvent,
  expectedWindow: BrowserWindow | null,
): void {
  if (!expectedWindow || expectedWindow.isDestroyed()) {
    throw new Error("VEYRA notification IPC rejected: application window unavailable.");
  }
  if (
    event.sender.isDestroyed() ||
    (event.senderFrame && event.senderFrame !== event.sender.mainFrame) ||
    event.sender.id !== expectedWindow.webContents.id
  ) {
    throw new Error("VEYRA notification IPC rejected: untrusted sender.");
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function registerNotificationIpc(
  options: RegisterNotificationIpcOptions,
): () => void {
  const { ipcMain, mainWindow, notificationCenter } = options;
  const getState = (event: IpcMainInvokeEvent) => {
    assertValidIpcSender(event, mainWindow());
    return notificationCenter.getSnapshot();
  };
  const dismiss = (event: IpcMainInvokeEvent, request: unknown) => {
    assertValidIpcSender(event, mainWindow());
    if (
      !isObject(request) ||
      Object.keys(request).some((key) => key !== "id") ||
      typeof request.id !== "string" ||
      request.id.length > 100
    ) {
      return { success: false, error: "Invalid notification request." };
    }
    return { success: notificationCenter.dismiss(request.id) };
  };
  const markAllRead = (event: IpcMainInvokeEvent) => {
    assertValidIpcSender(event, mainWindow());
    notificationCenter.markAllRead();
    return notificationCenter.getSnapshot();
  };
  const open = (event: IpcMainInvokeEvent, request: unknown) => {
    assertValidIpcSender(event, mainWindow());
    if (
      !isObject(request) ||
      Object.keys(request).some((key) => key !== "id") ||
      typeof request.id !== "string" ||
      request.id.length > 100
    ) {
      return { success: false, error: "Invalid notification request." };
    }
    return { success: notificationCenter.open(request.id) };
  };
  const setPreferences = (
    event: IpcMainInvokeEvent,
    request: unknown,
  ) => {
    assertValidIpcSender(event, mainWindow());
    if (
      !isObject(request) ||
      Object.keys(request).some(
        (key) => key !== "desktopEnabled" && key !== "updateNotifications",
      ) ||
      typeof request.desktopEnabled !== "boolean" ||
      typeof request.updateNotifications !== "boolean"
    ) {
      return { success: false, error: "Invalid notification preferences." };
    }
    const preferences: DesktopNotificationPreferences = {
      desktopEnabled: request.desktopEnabled,
      updateNotifications: request.updateNotifications,
    };
    return {
      success: true,
      data: notificationCenter.setPreferences(preferences),
    };
  };

  ipcMain.handle(IPC_CHANNELS.NOTIFICATIONS_GET_STATE, getState);
  ipcMain.handle(IPC_CHANNELS.NOTIFICATIONS_DISMISS, dismiss);
  ipcMain.handle(IPC_CHANNELS.NOTIFICATIONS_MARK_ALL_READ, markAllRead);
  ipcMain.handle(IPC_CHANNELS.NOTIFICATIONS_OPEN, open);
  ipcMain.handle(IPC_CHANNELS.NOTIFICATIONS_SET_PREFERENCES, setPreferences);

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.NOTIFICATIONS_GET_STATE);
    ipcMain.removeHandler(IPC_CHANNELS.NOTIFICATIONS_DISMISS);
    ipcMain.removeHandler(IPC_CHANNELS.NOTIFICATIONS_MARK_ALL_READ);
    ipcMain.removeHandler(IPC_CHANNELS.NOTIFICATIONS_OPEN);
    ipcMain.removeHandler(IPC_CHANNELS.NOTIFICATIONS_SET_PREFERENCES);
  };
}
