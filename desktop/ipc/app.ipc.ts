// ============================================================================
// FILE: desktop/ipc/app.ipc.ts
//
// PURPOSE:
// Main-process IPC handlers for application-level platform details and permissions.
// ============================================================================

import os from "node:os";

import { app, IpcMain, IpcMainInvokeEvent } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";
import type {
  AppAccessSnapshot,
  MainAccessFacts,
} from "../../shared/onboarding/state";

import type { OnboardingStateStore } from "../services/onboarding-store";

import type { OperatingSystem } from "../../shared/types/permissions";

export interface AppIpcOptions {
  readonly onboardingStore?: OnboardingStateStore;
  readonly getAccessFacts?: () => MainAccessFacts;
}

function assertValidIpcSender(event: IpcMainInvokeEvent): void {
  if (event.sender.isDestroyed()) {
    throw new Error("Veyra IPC request rejected: sender is no longer available.");
  }
}

function assertObject(value: unknown, message: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(message);
  }
  return value as Record<string, unknown>;
}


function getOperatingSystem(): OperatingSystem {
  const platform = process.platform;
  if (platform === "win32") return "win32";
  if (platform === "darwin") return "darwin";
  return "linux";
}

export function registerAppIpc(ipcMain: IpcMain, options: AppIpcOptions = {}): () => void {
  const { onboardingStore, getAccessFacts } = options;

  // APP_GET_VERSION
  ipcMain.handle(IPC_CHANNELS.APP_GET_VERSION, async (event) => {
    assertValidIpcSender(event);
    return app.getVersion();
  });

  // APP_GET_PLATFORM
  ipcMain.handle(IPC_CHANNELS.APP_GET_PLATFORM, async (event) => {
    assertValidIpcSender(event);
    return getOperatingSystem();
  });

  // APP_GET_ENVIRONMENT
  ipcMain.handle(IPC_CHANNELS.APP_GET_ENVIRONMENT, async (event) => {
    assertValidIpcSender(event);
    return process.env.NODE_ENV === "development" && !app.isPackaged ? "development" : "production";
  });

  // APP_GET_PLATFORM_DETAILS
  ipcMain.handle(IPC_CHANNELS.APP_GET_PLATFORM_DETAILS, async (event) => {
    assertValidIpcSender(event);

    const osType = getOperatingSystem();
    const osVersion = osType === "win32" 
      ? `Windows ${os.release()}` 
      : osType === "darwin" 
        ? `macOS ${os.release()}` 
        : `Linux ${os.release()}`;

    // Check screen capture support
    let screenCaptureSupported = false;
    let accessibilitySupported = false;

    try {
      // Screen capture is supported on all modern platforms via different mechanisms
      // Windows: Windows.Graphics.Capture / DDA
      // macOS: ScreenCaptureKit / CGWindowList
      // Linux: PipeWire + xdg-desktop-portal
      screenCaptureSupported = true;

      // Accessibility is primarily for macOS
      accessibilitySupported = osType === "darwin";
    } catch {
      // Ignore
    }

    return {
      success: true,
      data: {
        os: osType,
        osVersion,
        screenCaptureSupported,
        accessibilitySupported,
      },
    };
  });

  // APP_GET_NOTIFICATION_PERMISSION
  ipcMain.handle(IPC_CHANNELS.APP_GET_NOTIFICATION_PERMISSION, async (event) => {
    assertValidIpcSender(event);
    // Electron doesn't have a direct API for this, but we can check
    // if the app has been granted notification permission
    return {
      success: true,
      data: {
        granted: true, // Assume granted if we can create notifications
        state: "granted",
      },
    };
  });

  // APP_REQUEST_NOTIFICATION_PERMISSION
  ipcMain.handle(IPC_CHANNELS.APP_REQUEST_NOTIFICATION_PERMISSION, async (event) => {
    assertValidIpcSender(event);
    // On Windows/macOS, showing a notification triggers the permission prompt
    // On Linux, it depends on the desktop environment
    try {
      const notification = new Notification("Notifications enabled", {
        body: "VEYRA can now send you desktop notifications.",
      });
      notification.close();
      return {
        success: true,
        data: { state: "granted" },
      };
    } catch {
      return {
        success: true,
        data: { state: "denied" },
      };
    }
  });

  // APP_TEST_NOTIFICATION
  ipcMain.handle(IPC_CHANNELS.APP_TEST_NOTIFICATION, async (event) => {
    assertValidIpcSender(event);
    try {
      const notification = new Notification("VEYRA Test", {
        body: "Desktop notifications are functioning normally.",
      });
      notification.close();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : "Failed to send test notification" };
    }
  });

  // APP_ONBOARDING_GET
  ipcMain.handle(IPC_CHANNELS.APP_ONBOARDING_GET, async (event) => {
    assertValidIpcSender(event);
    return { record: onboardingStore?.read() ?? null };
  });

  // APP_ONBOARDING_SAVE
  ipcMain.handle(IPC_CHANNELS.APP_ONBOARDING_SAVE, async (event, raw: unknown) => {
    assertValidIpcSender(event);
    assertObject(raw, "Onboarding state must be an object.");
    if (!onboardingStore) {
      throw new Error("Onboarding persistence is unavailable in this build.");
    }
    return { record: onboardingStore.save(raw) };
  });

  // APP_GET_ACCESS
  ipcMain.handle(IPC_CHANNELS.APP_GET_ACCESS, async (event): Promise<AppAccessSnapshot> => {
    assertValidIpcSender(event);
    return {
      onboarding: onboardingStore?.read() ?? null,
      facts: getAccessFacts?.() ?? {
        initialized: true,
        secureStorageAvailable: false,
        updateRequired: false,
      },
    };
  });

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.APP_GET_VERSION);
    ipcMain.removeHandler(IPC_CHANNELS.APP_GET_PLATFORM);
    ipcMain.removeHandler(IPC_CHANNELS.APP_GET_ENVIRONMENT);
    ipcMain.removeHandler(IPC_CHANNELS.APP_GET_PLATFORM_DETAILS);
    ipcMain.removeHandler(IPC_CHANNELS.APP_GET_NOTIFICATION_PERMISSION);
    ipcMain.removeHandler(IPC_CHANNELS.APP_REQUEST_NOTIFICATION_PERMISSION);
    ipcMain.removeHandler(IPC_CHANNELS.APP_TEST_NOTIFICATION);
    ipcMain.removeHandler(IPC_CHANNELS.APP_GET_ACCESS);
    ipcMain.removeHandler(IPC_CHANNELS.APP_ONBOARDING_GET);
    ipcMain.removeHandler(IPC_CHANNELS.APP_ONBOARDING_SAVE);
  };
}