// desktop/main/startupWindow.ts
//
// The startup splash window. It is created before application services are
// initialized so the user always sees branded, honest progress instead of an
// empty desktop or a half-built dashboard.
//
// The splash deliberately has no preload script: it loads a self-contained
// data: document and receives updates through a single, JSON-encoded
// `executeJavaScript` call. That keeps the trusted surface tiny.

import { BrowserWindow } from "electron";

import {
  buildStartupMarkup,
  INITIAL_STARTUP_STATE,
  type StartupRenderState,
} from "./startupMarkup";

let splashWindow: BrowserWindow | null = null;
let pendingState: StartupRenderState | null = null;
let documentLoaded = false;

export function createStartupWindow(state: StartupRenderState = INITIAL_STARTUP_STATE): BrowserWindow {
  if (splashWindow && !splashWindow.isDestroyed()) {
    return splashWindow;
  }

  documentLoaded = false;

  const window = new BrowserWindow({
    width: 470,
    height: 292,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: true,
    fullscreenable: false,
    show: false,
    center: true,
    skipTaskbar: true,
    backgroundColor: "#0b0d10",
    title: "VEYRA",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: false,
      spellcheck: false,
    },
  });

  splashWindow = window;

  window.setMenuBarVisibility(false);

  window.webContents.on("did-finish-load", () => {
    documentLoaded = true;
    const latest = pendingState;
    pendingState = null;
    if (latest) void applyState(window, latest);
  });

  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });

  window.on("closed", () => {
    if (splashWindow === window) splashWindow = null;
    documentLoaded = false;
    pendingState = null;
  });

  void window
    .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildStartupMarkup(state))}`)
    .catch((error: unknown) => {
      // A splash that cannot render must never block the real window.
      console.warn("[VEYRA startup] Splash window could not load.", error);
    });

  return window;
}

async function applyState(window: BrowserWindow, state: StartupRenderState): Promise<void> {
  if (window.isDestroyed()) return;

  const payload = {
    label: state.label,
    detail: state.detail ?? "",
    progress: Math.min(100, Math.max(0, Math.round(state.progress * 100))),
  };

  try {
    await window.webContents.executeJavaScript(
      `window.__veyraSetStage(${JSON.stringify(payload)});`,
      true,
    );
  } catch {
    // The splash is cosmetic; never let a failed update break startup.
  }
}

export function updateStartupWindow(state: StartupRenderState): void {
  const window = splashWindow;
  if (!window || window.isDestroyed()) return;

  if (!documentLoaded || window.webContents.isLoading()) {
    pendingState = state;
    return;
  }

  void applyState(window, state);
}

export function closeStartupWindow(): void {
  const window = splashWindow;
  splashWindow = null;
  pendingState = null;
  documentLoaded = false;

  if (window && !window.isDestroyed()) {
    window.destroy();
  }
}

export function isStartupWindowOpen(): boolean {
  return Boolean(splashWindow && !splashWindow.isDestroyed());
}
