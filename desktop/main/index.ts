// desktop/main/index.ts

import { app, dialog, ipcMain } from "electron";
import type { BrowserWindow } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";

import {
  cancelProviderValidations,
  getActiveSessionCount,
  getProviderOperationStatus,
  initializeApplication,
  shutdownApplication,
  waitForProviderOperations,
} from "./appLifecycle";
import {
  ApplicationCloseGuard,
  type CloseConfirmationAction,
  type CloseConfirmationState,
} from "./applicationCloseGuard";

import {
  createMainWindow,
  focusMainWindow,
  getMainWindow,
  getOverlayWindowExported,
  isMainWindowAvailable,
  registerMainWindowCloseHandler,
} from "./windowManager";

const isDevelopment = process.env.NODE_ENV === "development" && !app.isPackaged;

let ipcRegistered = false;
let shuttingDown = false;

const closeGuard = new ApplicationCloseGuard({
  getActiveSessionCount,
  getProviderOperationStatus,
  cancelProviderOperations: cancelProviderValidations,
  waitForProviderOperations,
  showConfirmation: (_window, state) =>
    showCloseConfirmation(getMainWindow(), state),
  quit: () => app.quit(),
  onError: (message, error) => {
    console.error(`[VEYRA lifecycle] ${message}`, error);
  },
});

async function showCloseConfirmation(
  window: BrowserWindow | null,
  state: CloseConfirmationState,
): Promise<CloseConfirmationAction> {
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) {
      window.restore();
    }
    window.show();
  }

  const overlay = getOverlayWindowExported();
  const restoreOverlay = Boolean(
    overlay && !overlay.isDestroyed() && overlay.isVisible(),
  );
  if (restoreOverlay) {
    overlay?.hide();
  }

  let action: CloseConfirmationAction = "stay";
  try {
    const isActive = state === "active";
    const isProviderCancellable = state === "provider-cancellable";
    const isProviderWaiting = state === "provider-waiting";
    const options = {
      type: "warning" as const,
      title: isActive
        ? "A VEYRA session is still active"
        : isProviderCancellable
          ? "Provider verification is still in progress"
          : isProviderWaiting
            ? "VEYRA is saving your provider securely"
            : "VEYRA could not check your session",
      message: isActive
        ? "Quitting VEYRA will stop live assistance."
        : isProviderCancellable
          ? "VEYRA is checking the selected provider."
          : isProviderWaiting
            ? "The provider was validated; secure storage is finishing."
            : "VEYRA could not confirm whether a session is active.",
      detail: isActive
        ? "If shutdown completes normally, your session will be saved as paused. Live audio assistance will not resume automatically."
        : isProviderCancellable
          ? "VEYRA can cancel checks that are still validating; any credential already being saved is allowed to finish. A cancelled replacement leaves the previously stored credential unchanged, and an unsaved key draft will not be kept."
          : isProviderWaiting
            ? "Wait for secure storage to finish before quitting. VEYRA will then report the actual saved provider state when reopened."
            : "To protect your work, keep VEYRA open or minimise the dashboard. Quitting may interrupt active assistance.",
      buttons: isActive
        ? ["Keep VEYRA open", "Minimise dashboard", "Stop assistance and quit"]
        : isProviderCancellable
          ? [
              "Keep setting up",
              "Minimise dashboard",
              "Cancel verification and quit",
              "Wait for verification and quit",
            ]
          : isProviderWaiting
            ? [
                "Keep setting up",
                "Minimise dashboard",
                "Wait for secure storage and quit",
              ]
            : ["Keep VEYRA open", "Minimise dashboard", "Quit VEYRA anyway"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const response =
      window && !window.isDestroyed()
        ? await dialog.showMessageBox(window, options)
        : await dialog.showMessageBox(options);
    if (response === 1) {
      action = "minimize";
    } else if (isProviderCancellable && response === 2) {
      action = "cancel-provider-and-quit";
    } else if (
      (isProviderCancellable && response === 3) ||
      (isProviderWaiting && response === 2)
    ) {
      action = "wait-and-quit";
    } else if (response === 2) {
      action = "quit";
    }
    return action;
  } finally {
    if (
      !["quit", "cancel-provider-and-quit", "wait-and-quit"].includes(action) &&
      restoreOverlay &&
      overlay &&
      !overlay.isDestroyed()
    ) {
      overlay.show();
    }
  }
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
    if (!isMainWindowAvailable()) {
      createMainWindow();
    } else {
      focusMainWindow();
    }
  });

  registerMainWindowCloseHandler((event, window) => {
    closeGuard.handleMainWindowClose(event, window);
  });

  app.on("before-quit", (event) => {
    if (closeGuard.handleBeforeQuit(event, getMainWindow())) {
      return;
    }

    if (shuttingDown) {
      return;
    }

    shuttingDown = true;

    event.preventDefault();

    void shutdownApplication().finally(() => {
      app.quit();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}

async function bootstrap(): Promise<void> {
  try {
    console.info("[VEYRA startup] Waiting for Electron readiness.");
    await app.whenReady();
    console.info("[VEYRA startup] Electron is ready; initializing application services.");

    app.setAppUserModelId("com.veyra.desktop");

    await initializeApplication();
    console.info("[VEYRA startup] Application services initialized; creating the main window.");

    registerIPC();
    registerSecurityHandlers();
    registerApplicationEvents();

    createMainWindow();
  } catch (error) {
    console.error("[Veyra] Failed to bootstrap application.", error);

    app.exit(1);
  }
}

void bootstrap();
