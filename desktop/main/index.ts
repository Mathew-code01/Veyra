// desktop/main/index.ts

import { app, BrowserWindow, dialog, ipcMain } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";

import { initializeApplication, shutdownApplication } from "./appLifecycle";

import { openDiagnosticsFolder } from "./diagnosticsPaths";
import {
  completeStartup,
  getStartupFailureCopy,
  onStartupStage,
  recordMainProcessError,
  recordStartupFailure,
  recordStartupStage,
} from "../services/diagnostics";
import { progressForStage } from "./startupMarkup";
import { closeStartupWindow, createStartupWindow, updateStartupWindow } from "./startupWindow";

import {
  createMainWindow,
  focusMainWindow,
  getMainWindow,
  isMainWindowAvailable,
  setMainWindowReadyCallback,
} from "./windowManager";

const isDevelopment = process.env.NODE_ENV === "development" && !app.isPackaged;

const SHUTDOWN_TIMEOUT_MS = 8_000;
const SLOW_STARTUP_HINT_MS = 12_000;

let ipcRegistered = false;
let shuttingDown = false;
let startupStageUnsubscribe: (() => void) | null = null;
let slowStartupTimer: NodeJS.Timeout | null = null;

function clearSlowStartupTimer(): void {
  if (slowStartupTimer) {
    clearTimeout(slowStartupTimer);
    slowStartupTimer = null;
  }
}

function stopStartupUpdates(): void {
  clearSlowStartupTimer();
  startupStageUnsubscribe?.();
  startupStageUnsubscribe = null;
}

function registerIPC(): void {
  if (ipcRegistered) {
    return;
  }

  ipcRegistered = true;

  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    const window = getMainWindow();

    if (!window || window.isDestroyed()) {
      return {
        success: false,
        reason: "window-unavailable",
      };
    }

    window.minimize();

    return {
      success: true,
    };
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_MAXIMIZE, () => {
    const window = getMainWindow();

    if (!window || window.isDestroyed()) {
      return {
        success: false,
        reason: "window-unavailable",
      };
    }

    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }

    return {
      success: true,
      maximized: window.isMaximized(),
    };
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    const window = getMainWindow();

    if (!window || window.isDestroyed()) {
      return {
        success: false,
        reason: "window-unavailable",
      };
    }

    window.close();

    return {
      success: true,
    };
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_IS_MAXIMIZED, () => {
    const window = getMainWindow();

    if (!window || window.isDestroyed()) {
      return false;
    }

    return window.isMaximized();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_IS_AVAILABLE, () => {
    return isMainWindowAvailable();
  });
}

function registerSecurityHandlers(): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event, navigationUrl) => {
      if (isDevelopment) {
        const developmentOrigins = [
          "http://localhost:5174",
          "http://127.0.0.1:5174",
        ];

        if (
          developmentOrigins.some((origin) => navigationUrl.startsWith(origin))
        ) {
          return;
        }
      }

      event.preventDefault();
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://") && isDevelopment) {
        return {
          action: "allow",
        };
      }

      return {
        action: "deny",
      };
    });
  });
}

function registerApplicationEvents(): void {
  app.on("activate", () => {
    if (!app.isReady() || shuttingDown) {
      return;
    }

    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    } else {
      focusMainWindow();
    }
  });

  app.on("before-quit", (event) => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;

    event.preventDefault();

    /*
     * Shutdown must always terminate. A hung service used to keep the process
     * alive forever because `finally` only runs when the promise settles.
     * Diagnostics are flushed by shutdownApplicationServices; after the grace
     * period the process exits regardless.
     */
    const timeout = new Promise<"timeout">((resolve) => {
      setTimeout(() => resolve("timeout"), SHUTDOWN_TIMEOUT_MS).unref();
    });

    void Promise.race([shutdownApplication(), timeout]).finally(() => {
      app.exit(0);
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}

function registerProcessErrorHandlers(): void {
  process.on("uncaughtException", (error) => {
    recordMainProcessError("uncaught-exception", error);
    console.error("[VEYRA] Uncaught main-process exception.", error);
  });

  process.on("unhandledRejection", (reason) => {
    recordMainProcessError("unhandled-rejection", reason);
    console.error("[VEYRA] Unhandled main-process rejection.", reason);
  });
}

/**
 * Show a plain-language startup failure with real recovery options. The dialog
 * loops so "Open diagnostics folder" returns the user to the same decision
 * instead of dropping them out of the app with no next step.
 */
async function reportStartupFailure(error: unknown): Promise<void> {
  stopStartupUpdates();
  closeStartupWindow();

  const snapshot = recordStartupFailure(error);
  const copy = getStartupFailureCopy(error);
  console.error("[VEYRA] Failed to bootstrap application.", error);

  const technical = snapshot.failure
    ? `${snapshot.failure.technicalDetails}`
    : error instanceof Error
      ? error.message
      : String(error);

  /*
   * Automated tests must never block on a native dialog. In that mode the same
   * redacted report is written to stderr and the process exits non-zero, so a
   * real startup failure still fails CI loudly instead of hanging.
   */
  if (process.env.VEYRA_E2E === "1") {
    console.error(`[VEYRA startup] ${copy.title}\n${copy.message}\n${technical}`);
    app.exit(1);
    return;
  }

  for (;;) {
    const result = await dialog.showMessageBox({
      type: "error",
      title: "VEYRA could not start",
      message: copy.title,
      detail: [
        copy.message,
        "",
        copy.dataImpact,
        "",
        `What you can do: ${copy.recovery}`,
        "",
        `Technical details (${snapshot.failure?.category ?? "unknown"}):`,
        technical,
      ].join("\n"),
      buttons: ["Restart VEYRA", "Open diagnostics folder", "Quit"],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });

    if (result.response === 0) {
      app.relaunch();
      app.exit(0);
      return;
    }

    if (result.response === 1) {
      await openDiagnosticsFolder();
      continue;
    }

    app.exit(1);
    return;
  }
}

async function bootstrap(): Promise<void> {
  try {
    recordStartupStage("boot", "Starting VEYRA");

    console.info("[VEYRA startup] Waiting for Electron readiness.");
    await app.whenReady();
    if (shuttingDown) {
      return;
    }

    console.info("[VEYRA startup] Electron is ready; initializing application services.");

    app.setAppUserModelId("com.veyra.desktop");

    // BrowserWindow cannot be created before `whenReady`. The splash covers
    // service initialization, which is the slow part of startup.
    createStartupWindow({
      stage: "boot",
      label: "Starting VEYRA",
      progress: progressForStage("boot"),
    });

    startupStageUnsubscribe = onStartupStage((stage, label, detail) => {
      updateStartupWindow({
        stage,
        label,
        ...(detail ? { detail } : {}),
        progress: progressForStage(stage),
      });
    });

    slowStartupTimer = setTimeout(() => {
      updateStartupWindow({
        stage: "services",
        label: "Still starting — this can take a moment",
        detail: "VEYRA is preparing local storage and models. Your data stays on this device.",
        progress: 0.82,
      });
    }, SLOW_STARTUP_HINT_MS);
    slowStartupTimer.unref();

    await initializeApplication();
    if (shuttingDown) {
      return;
    }

    console.info("[VEYRA startup] Application services initialized; creating the main window.");

    registerIPC();
    registerSecurityHandlers();

    recordStartupStage("renderer", "Opening your workspace");
    updateStartupWindow({
      stage: "renderer",
      label: "Opening your workspace",
      progress: progressForStage("renderer"),
    });

    /*
     * The splash is closed only once the real interface is visible, so the user
     * never sees an empty frame between startup and the workspace.
     */
    setMainWindowReadyCallback(() => {
      stopStartupUpdates();
      closeStartupWindow();
      completeStartup();
    });

    createMainWindow();
  } catch (error) {
    if (shuttingDown) {
      return;
    }

    await reportStartupFailure(error);
  }
}

// --------------------------------------------------------------------------
// Single instance
//
// Double-clicking the launcher while VEYRA is already running used to start a
// second process that fought over the same SQLite file and credential store.
// Only one instance may own the workspace; later launches focus the existing
// window instead.
// --------------------------------------------------------------------------

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  // A second copy: the first instance receives `second-instance` and focuses
  // its window, so this process exits without touching the database.
  app.quit();
} else {
  app.on("second-instance", () => {
    if (isMainWindowAvailable()) {
      focusMainWindow();
      return;
    }

    // Startup may still be in progress; the window is created as part of it.
    if (app.isReady() && !shuttingDown) {
      createMainWindow();
    }
  });

  registerProcessErrorHandlers();

  // Register quit handling before startup begins. Otherwise a quit request
  // that arrives while services are still initializing is not intercepted,
  // and the bootstrap continuation can create the main window after quit has
  // started, leaving the process alive.
  registerApplicationEvents();

  void bootstrap();
}
