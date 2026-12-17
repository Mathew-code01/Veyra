// desktop/main/windowManager.ts

import {
  app,
  BrowserWindow,
  dialog,
  nativeImage,
  screen,
  shell,
  type NativeImage,
} from "electron";
import path from "node:path";

import { recordMainProcessError } from "../services/diagnostics";
import { openDiagnosticsFolder } from "./diagnosticsPaths";
import { configureSessionPermissions } from "./sessionPermissions";

import {
  createOverlayWindow,
  destroyOverlayWindow,
  focusOverlayWindow,
  getOverlayState,
  getOverlayWindow,
  hideOverlayWindow,
  isOverlayAvailable,
  registerOverlayIpcHandlers,
  setOverlayAlwaysOnTop,
  setOverlayOpacity,
  setOverlayPosition,
  setOverlaySize,
  showOverlayWindow,
  toggleOverlayWindow,
} from "../windows/overlayWindow";

let mainWindow: BrowserWindow | null = null;
let overlayCleanup: (() => void) | null = null;
let mainWindowReadyCallback: (() => void) | null = null;
let recoveryDialogOpen = false;
let loadFailureAttempts = 0;
let appQuitting = false;
const rendererCrashTimestamps: number[] = [];

app.on("before-quit", () => {
  appQuitting = true;
});

const isDevelopment = process.env.NODE_ENV === "development";

const rendererUrl = process.env.VEYRA_RENDERER_URL ?? "http://localhost:5174";

/**
 * Resolve a path against the application root.
 *
 * Electron runs the compiled main process from `dist-electron/desktop/main`,
 * which is not the package root: inside `app.asar` the renderer lives at
 * `client/dist` and the icons at `build/icons`. Counting `..` segments from the
 * compiled file silently pointed one level too high in production builds, so
 * the packaged app loaded no renderer at all. `app.getAppPath()` is the
 * authoritative package root in both development and packaged runs.
 */
function applicationPath(...segments: string[]): string {
  return path.join(app.getAppPath(), ...segments);
}

/**
 * Windows and macOS take the window icon from the packaged executable or app
 * bundle. Linux reads it from the window itself, so the PNG is shipped inside
 * the app and referenced explicitly.
 */
function getWindowIcon(): NativeImage | undefined {
  if (process.platform === "win32" || process.platform === "darwin") {
    return undefined;
  }

  const iconPath = applicationPath("build/icons/icon.png");
  const icon = nativeImage.createFromPath(iconPath);

  return icon.isEmpty() ? undefined : icon;
}

export function createMainWindow(): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.focus();

    return mainWindow;
  }

  const windowIcon = getWindowIcon();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 360,
    minHeight: 520,

    show: false,

    backgroundColor: "#0b0d10",

    title: "VEYRA",

    // Passing `icon: undefined` makes Electron warn that the argument is not a
    // path or NativeImage, so only set the option when a PNG was loaded.
    ...(windowIcon ? { icon: windowIcon } : {}),

    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),

      contextIsolation: true,

      nodeIntegration: false,

      sandbox: true,

      webSecurity: true,

      allowRunningInsecureContent: false,

      spellcheck: true,
    },
  });

  configureWindow(mainWindow);
  configureSessionPermissions(mainWindow.webContents.session, isAllowedRendererUrl);
  configureExternalNavigation(mainWindow);
  configureWindowLifecycle(mainWindow);
  configureRendererResilience(mainWindow);

  void loadRenderer(mainWindow);

  return mainWindow;
}

export function getMainWindow(): BrowserWindow | null {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return null;
  }

  return mainWindow;
}

export function isMainWindowAvailable(): boolean {
  return Boolean(mainWindow && !mainWindow.isDestroyed());
}

/**
 * Register a one-shot callback for the next time the main window is actually
 * visible. The startup splash uses this so it is never closed before the real
 * interface is on screen (which would flash an empty desktop).
 */
export function setMainWindowReadyCallback(callback: (() => void) | null): void {
  mainWindowReadyCallback = callback;
}

export function focusMainWindow(): void {
  const window = getMainWindow();

  if (!window) {
    return;
  }

  if (window.isMinimized()) {
    window.restore();
  }

  window.show();
  window.focus();
}

export function destroyMainWindow(): void {
  const window = getMainWindow();

  if (!window) {
    return;
  }

  window.destroy();
  mainWindow = null;
}

export function registerOverlayIpc(ipcMain: import("electron").IpcMain): void {
  if (overlayCleanup) {
    return;
  }
  overlayCleanup = registerOverlayIpcHandlers(ipcMain);
}

export function cleanupOverlayIpc(): void {
  if (overlayCleanup) {
    overlayCleanup();
    overlayCleanup = null;
  }
}

// --------------------------------------------------------------------------
// Overlay window management
// --------------------------------------------------------------------------

export function createOverlayWindowExported(opts?: {
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly opacity?: number;
  readonly alwaysOnTop?: boolean;
  readonly showOnCreate?: boolean;
  readonly sessionId?: string;
}): BrowserWindow | null {
  return createOverlayWindow(opts);
}

export function getOverlayWindowExported(): BrowserWindow | null {
  return getOverlayWindow();
}

export function isOverlayAvailableExported(): boolean {
  return isOverlayAvailable();
}

export function focusOverlayWindowExported(): void {
  focusOverlayWindow();
}

export function hideOverlayWindowExported(): void {
  hideOverlayWindow();
}

export function showOverlayWindowExported(sessionId?: string): void {
  showOverlayWindow(sessionId);
}

export function toggleOverlayWindowExported(): void {
  toggleOverlayWindow();
}

export function setOverlayOpacityExported(opacity: number): void {
  setOverlayOpacity(opacity);
}

export function setOverlayAlwaysOnTopExported(alwaysOnTop: boolean): void {
  setOverlayAlwaysOnTop(alwaysOnTop);
}

export function setOverlayPositionExported(x: number, y: number): void {
  setOverlayPosition(x, y);
}

export function setOverlaySizeExported(width: number, height: number): void {
  setOverlaySize(width, height);
}

export function getOverlayStateExported() {
  return getOverlayState();
}

function configureWindow(window: BrowserWindow): void {
  const display = screen.getPrimaryDisplay();

  const workArea = display.workAreaSize;

  const width = Math.min(1440, workArea.width);
  const height = Math.min(920, workArea.height);

  window.setSize(width, height);
  window.center();

  window.on("ready-to-show", () => {
    if (!window.isDestroyed()) {
      window.show();
    }

    const callback = mainWindowReadyCallback;
    mainWindowReadyCallback = null;
    callback?.();
  });
}

function configureExternalNavigation(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }

    return {
      action: "deny",
    };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (isAllowedRendererUrl(url)) {
      return;
    }

    event.preventDefault();

    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
  });
}

function configureWindowLifecycle(window: BrowserWindow): void {
  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });
}

// --------------------------------------------------------------------------
// Renderer resilience
// --------------------------------------------------------------------------

const CRASH_RECOVERY_WINDOW_MS = 5 * 60_000;
const MAX_AUTOMATIC_CRASH_RELOADS = 2;
const MAX_LOAD_RETRIES = 3;

/**
 * Bound automatic recovery. A renderer that crashes in a loop must eventually
 * surface a recovery dialog instead of silently restarting forever.
 */
function shouldAutoReloadAfterCrash(): boolean {
  const now = Date.now();

  while (
    rendererCrashTimestamps.length > 0 &&
    now - rendererCrashTimestamps[0] > CRASH_RECOVERY_WINDOW_MS
  ) {
    rendererCrashTimestamps.shift();
  }

  rendererCrashTimestamps.push(now);

  return rendererCrashTimestamps.length <= MAX_AUTOMATIC_CRASH_RELOADS;
}

function reloadRenderer(window: BrowserWindow, delayMs = 0): void {
  const run = () => {
    if (window.isDestroyed()) return;

    try {
      window.webContents.reload();
    } catch (error) {
      recordMainProcessError("renderer-reload", error);
    }
  };

  if (delayMs <= 0) {
    run();
    return;
  }

  setTimeout(run, delayMs).unref();
}

/**
 * Plain-language recovery dialog. It never promises that data was saved and it
 * never offers a destructive "reset" action: the database and credentials are
 * left exactly as they are.
 */
async function showRecoveryDialog(window: BrowserWindow, message: string): Promise<void> {
  if (recoveryDialogOpen) return;
  recoveryDialogOpen = true;

  try {
    const options: Electron.MessageBoxOptions = {
      type: "error",
      title: "VEYRA needs to reload",
      message: "VEYRA's window stopped unexpectedly",
      detail: `${message}\n\nYour saved workspace, database and credentials were not changed.`,
      buttons: ["Reload window", "Open diagnostics folder", "Quit VEYRA"],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    };

    const result = window.isDestroyed()
      ? await dialog.showMessageBox(options)
      : await dialog.showMessageBox(window, options);

    if (result.response === 0) {
      reloadRenderer(window);
    } else if (result.response === 1) {
      await openDiagnosticsFolder();
    } else {
      app.quit();
    }
  } finally {
    recoveryDialogOpen = false;
  }
}

async function showUnresponsiveDialog(window: BrowserWindow): Promise<void> {
  if (recoveryDialogOpen) return;
  recoveryDialogOpen = true;

  try {
    const options: Electron.MessageBoxOptions = {
      type: "warning",
      title: "VEYRA is not responding",
      message: "VEYRA is taking longer than expected to respond",
      detail:
        "The window may be busy finishing a local task. You can keep waiting, or reload the window. Reloading does not delete your saved workspace.",
      buttons: ["Keep waiting", "Reload window", "Open diagnostics folder"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };

    const result = window.isDestroyed()
      ? await dialog.showMessageBox(options)
      : await dialog.showMessageBox(window, options);

    if (result.response === 1) {
      reloadRenderer(window);
    } else if (result.response === 2) {
      await openDiagnosticsFolder();
    }
  } finally {
    recoveryDialogOpen = false;
  }
}

function configureRendererResilience(window: BrowserWindow): void {
  const contents = window.webContents;

  contents.on("did-finish-load", () => {
    loadFailureAttempts = 0;
  });

  contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;

    // -3 / 3 are ERR_ABORTED: a newer navigation superseded this one.
    if (errorCode === -3 || errorCode === 3) return;

    recordMainProcessError(
      "renderer-load",
      `${errorDescription || "load failed"} (code ${errorCode}) for ${validatedURL}`,
    );

    if (loadFailureAttempts < MAX_LOAD_RETRIES) {
      loadFailureAttempts += 1;
      reloadRenderer(window, 700 * loadFailureAttempts);
      return;
    }

    void showRecoveryDialog(
      window,
      "The VEYRA interface could not be loaded from this installation. A missing or incomplete installation is the usual cause; reinstalling from the official release page fixes it without deleting your data.",
    );
  });

  contents.on("render-process-gone", (_event, details) => {
    if (appQuitting || window.isDestroyed()) return;
    if (details.reason === "clean-exit") return;

    recordMainProcessError(
      "renderer-crash",
      `renderer ${details.reason} (exit code ${String(details.exitCode)})`,
    );

    if (shouldAutoReloadAfterCrash()) {
      reloadRenderer(window, 500);
      return;
    }

    void showRecoveryDialog(
      window,
      "The VEYRA window closed unexpectedly and could not recover automatically.",
    );
  });

  window.on("unresponsive", () => {
    recordMainProcessError("renderer-unresponsive", "window did not respond within the timeout");
    void showUnresponsiveDialog(window);
  });
}

async function loadRenderer(window: BrowserWindow): Promise<void> {
  try {
    if (isDevelopment) {
      await window.loadURL(rendererUrl);

      if (process.env.VEYRA_DEVTOOLS === "true") {
        window.webContents.openDevTools({
          mode: "detach",
        });
      }

      return;
    }

    const indexPath = applicationPath("client/dist/index.html");

    await window.loadFile(indexPath);
  } catch (error) {
    reportRendererFailure(window, error);
  }
}

function reportRendererFailure(window: BrowserWindow, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);

  recordMainProcessError("renderer-load", message);

  if (window.isDestroyed()) {
    return;
  }

  // A package that omitted the renderer used to fail silently: the window was
  // created with `show: false`, `ready-to-show` never fired, and the app looked
  // like it had not started. Make the fault visible, with a way to reach the
  // diagnostics instead of a dead end.
  window.show();

  void showRecoveryDialog(
    window,
    "The VEYRA interface could not be loaded. The installation may be incomplete; reinstalling from the official release page fixes this without deleting your workspace.",
  );
}

function isAllowedRendererUrl(url: string): boolean {
  if (isDevelopment) {
    try {
      const parsed = new URL(url);
      return (
        parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
        parsed.port === "5174"
      );
    } catch {
      return false;
    }
  }

  return url.startsWith("file://");
}

function isAllowedExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);

    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}
