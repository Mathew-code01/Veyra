// desktop/main/index.ts

import { app, dialog, ipcMain } from "electron";
import type { BrowserWindow } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";

import {
  getActiveSessionCount,
  initializeApplication,
  shutdownApplication,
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
  const restoreOverlay = Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible());
  if (restoreOverlay) {
    overlay?.hide();
  }

  let action: CloseConfirmationAction = "stay";
  try {
    const isActive = state === "active";
    const options = {
      type: "warning" as const,
      title: isActive ? "A VEYRA session is still active" : "VEYRA could not check your session",
      message: isActive
        ? "Quitting VEYRA will stop live assistance."
        : "VEYRA could not confirm whether a session is active.",
      detail: isActive
        ? "If shutdown completes normally, your session will be saved as paused. Live audio assistance will not resume automatically."
        : "To protect your work, keep VEYRA open or minimise the dashboard. Quitting may interrupt active assistance.",
      buttons: isActive
        ? ["Keep VEYRA open", "Minimise dashboard", "Stop assistance and quit"]
        : ["Keep VEYRA open", "Minimise dashboard", "Quit VEYRA anyway"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const response =
      window && !window.isDestroyed()
        ? await dialog.showMessageBox(window, options)
        : await dialog.showMessageBox(options);
    action =
      response === 1
        ? "minimize"
        : response === 2
          ? "quit"
          : "stay";
    return action;
  } finally {
    if (action !== "quit" && restoreOverlay && overlay && !overlay.isDestroyed()) {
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
