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
  configureExternalNavigation(mainWindow);
  configureWindowLifecycle(mainWindow);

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

  console.error("[VEYRA] Failed to load renderer.", error);

  // A package that omitted the renderer used to fail silently: the window was
  // created with `show: false`, `ready-to-show` never fired, and the app looked
  // like it had not started. Make the fault visible instead.
  if (window.isDestroyed()) {
    return;
  }

  window.show();

  dialog.showErrorBox(
    "VEYRA could not start",
    `The VEYRA interface could not be loaded.\n\n${message}\n\nReinstall VEYRA from a fresh download.`,
  );
}

function isAllowedRendererUrl(url: string): boolean {
  if (isDevelopment) {
    return (
      url.startsWith("http://localhost:5174") ||
      url.startsWith("http://127.0.0.1:5174")
    );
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
