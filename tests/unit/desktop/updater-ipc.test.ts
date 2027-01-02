import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { IpcMain, BrowserWindow } from "electron";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  app: { getVersion: () => "0.5.7", isPackaged: false },
  dialog: { showMessageBox: vi.fn() },
}));

vi.mock("electron-updater", () => ({
  autoUpdater: {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    allowDowngrade: false,
    logger: null,
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    on: vi.fn(),
    removeAllListeners: vi.fn(),
  },
}));

vi.mock("electron-store", () => ({
  default: class MockStore {
    private data = new Map<string, unknown>();
    get<T>(key: string, fallback: T): T {
      return this.data.has(key) ? (this.data.get(key) as T) : fallback;
    }
    set(key: string, value: unknown): void {
      this.data.set(key, value);
    }
  },
}));

import {
  formatUpdaterError,
  getUpdaterPlatformSupport,
  registerUpdaterIpc,
  validateUpdateFeedUrl,
  type UpdaterLike,
  type UpdaterStoreLike,
} from "../../../desktop/ipc/updater.ipc";
import {
  compareReleaseVersions,
  isBelowMinimumSupportedVersion,
  isSupportedReleaseVersion,
} from "../../../desktop/services/update-policy";
import { UPDATER_IPC_CHANNELS } from "../../../shared/contracts/updater.contract";

class MockUpdater extends EventEmitter implements UpdaterLike {
  channel?: string;
  autoDownload = false;
  autoInstallOnAppQuit = false;
  allowPrerelease = false;
  allowDowngrade = false;
  logger: UpdaterLike["logger"] = null;
  setFeedURL = vi.fn();
  checkForUpdates = vi.fn();
  downloadUpdate = vi.fn();
  quitAndInstall = vi.fn();
}

function makeStore(initial: Record<string, unknown> = {}): UpdaterStoreLike {
  const data = new Map<string, unknown>(Object.entries(initial));
  return {
    get<T>(key: string, fallback: T): T {
      return data.has(key) ? (data.get(key) as T) : fallback;
    },
    set(key: string, value: unknown): void {
      data.set(key, value);
    },
  };
}

function makeIpcMain() {
  const handlers = new Map<string, (...args: any[]) => any>();
  const ipcMain = {
    handle: vi.fn((channel: string, handler: (...args: any[]) => any) => {
      handlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => {
      handlers.delete(channel);
    }),
  } as unknown as IpcMain;
  return { ipcMain, handlers };
}

function makeWindow() {
  const send = vi.fn();
  const window = {
    isDestroyed: () => false,
    webContents: { id: 42, send },
  } as unknown as BrowserWindow;
  return { window, send };
}

function makeEvent(destroyed = false, subframe = false, senderId = 42) {
  const mainFrame = {};
  return {
    sender: { id: senderId, isDestroyed: () => destroyed, mainFrame },
    senderFrame: subframe ? {} : mainFrame,
  };
}

describe("updater platform support & validation helpers", () => {
  it("compares supported stable and beta versions for minimum-version gating", () => {
    expect(isSupportedReleaseVersion("0.5.8-beta.2")).toBe(true);
    expect(isSupportedReleaseVersion("0.5.8-rc.1")).toBe(false);
    expect(isSupportedReleaseVersion("9007199254740992.0.0")).toBe(false);
    expect(compareReleaseVersions("0.5.8-beta.10", "0.5.8-beta.2")).toBeGreaterThan(0);
    expect(compareReleaseVersions("0.5.8-beta.10", "0.5.8")).toBeLessThan(0);
    expect(isBelowMinimumSupportedVersion("0.5.7", "0.5.8")).toBe(true);
    expect(isBelowMinimumSupportedVersion("0.5.8", "0.5.8")).toBe(false);
  });

  it("disables in-app updates for Windows portable and non-AppImage Linux packages", () => {
    expect(getUpdaterPlatformSupport("win32", {})).toEqual({ supported: true });
    expect(getUpdaterPlatformSupport("win32", { PORTABLE_EXECUTABLE_DIR: "D:\\Portable" }).supported).toBe(false);
    expect(getUpdaterPlatformSupport("linux", { APPIMAGE: "/tmp/veyra.AppImage" })).toEqual({ supported: true });
    expect(getUpdaterPlatformSupport("linux", {}).supported).toBe(false);
    expect(getUpdaterPlatformSupport("darwin", {})).toEqual({ supported: true });
  });

  it("accepts only HTTPS feed URLs without embedded credentials", () => {
    expect(validateUpdateFeedUrl(undefined)).toBeUndefined();
    expect(validateUpdateFeedUrl("")).toBeUndefined();
    expect(validateUpdateFeedUrl("https://releases.veyra.example/desktop/")).toBe("https://releases.veyra.example/desktop");
    expect(() => validateUpdateFeedUrl("http://releases.veyra.example/desktop")).toThrow(/HTTPS/);
    expect(() => validateUpdateFeedUrl("https://user:pass@releases.veyra.example")).toThrow(/credentials/);
    expect(() => validateUpdateFeedUrl("not-a-url")).toThrow(/Invalid/);
  });

  it("formats network, integrity, disk, permission, metadata, 404, and macOS signing errors safely", () => {
    expect(formatUpdaterError(new Error("getaddrinfo ENOTFOUND github.com"), "win32")).toMatch(/internet connection/i);
    expect(formatUpdaterError(new Error("sha512 checksum mismatch"), "win32")).toMatch(/integrity/i);
    expect(formatUpdaterError(new Error("ENOSPC: disk full"), "win32")).toMatch(/free space/i);
    expect(formatUpdaterError(new Error("EACCES: permission denied"), "win32")).toMatch(/Windows didn't allow/i);
    expect(formatUpdaterError(new Error("The release declares an unsupported version format."), "win32")).toMatch(/invalid or incompatible/i);
    expect(formatUpdaterError(new Error("HttpError: 404 Not Found"), "linux")).toMatch(/No compatible release/i);
    expect(formatUpdaterError(new Error("Could not get code signature for running application"), "darwin")).toMatch(/signed and notarized/i);
    const unexpected = formatUpdaterError(new Error("Unexpected failure at C:\\Users\\Private\\update-cache"));
    expect(unexpected).toMatch(/couldn't complete the update/i);
    expect(unexpected).not.toContain("C:\\Users\\Private");
  });
});

describe("registerUpdaterIpc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("runs check -> download -> install lifecycle with explicit user consent and progress broadcasts", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window, send } = makeWindow();
    const store = makeStore();
    const publishUpdateReady = vi.fn();
    const publishUpdateFailure = vi.fn();

    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: {
        version: "0.5.8",
        releaseDate: "2026-12-04T00:00:00Z",
        releaseNotes: "Stability improvements",
        files: [{ url: "https://github.com/Mathew-code01/Veyra/releases/download/v0.5.8/Veyra-Setup-0.5.8.exe", size: 1024 }],
      },
    });
    updater.downloadUpdate.mockImplementation(async () => {
      updater.emit("download-progress", { percent: 50, transferred: 512, total: 1024, bytesPerSecond: 256 });
      updater.emit("update-downloaded", { version: "0.5.8" });
      return ["C:\\temp\\Veyra-Setup-0.5.8.exe"];
    });

    const cleanup = registerUpdaterIpc({
      mainWindow: () => window,
      ipcMain,
      updater,
      settingsStore: store,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
      notificationCenter: { publishUpdateReady, publishUpdateFailure },
    });

    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(updater.allowDowngrade).toBe(false);
    expect(updater.channel).toBe("latest");

    const checkResult = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(), { force: true });
    expect(checkResult.success).toBe(true);
    expect(checkResult.data).toMatchObject({
      hasUpdate: true,
      latestVersion: "0.5.8",
      currentVersion: "0.5.7",
      releaseNotes: "Stability improvements",
    });
    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.releaseNotes).toBe("Stability improvements");
    expect(send).toHaveBeenCalledWith(
      UPDATER_IPC_CHANNELS.ON_STATE_CHANGE,
      expect.objectContaining({ releaseNotes: "Stability improvements" }),
    );

    const downloadResult = await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent(), { version: "0.5.8" });
    expect(downloadResult).toEqual({ success: true });
    expect(send).toHaveBeenCalledWith(UPDATER_IPC_CHANNELS.ON_DOWNLOAD_PROGRESS, expect.objectContaining({ percent: 50 }));
    expect(publishUpdateReady).toHaveBeenCalledWith("0.5.8");

    // Defer install ("Later")
    const deferResult = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: false });
    expect(deferResult).toEqual({ success: true });
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(store.get("pendingInstallVersion", null)).toBe("0.5.8");

    // Explicit restart to install
    const installResult = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(installResult).toEqual({ success: true });
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true);
    expect(store.get("pendingInstallVersion", null)).toBe("0.5.8");
    const duplicateInstall = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(duplicateInstall.success).toBe(false);
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
    updater.emit("error", new Error("EACCES: installer permission denied"));
    const installFailure = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(installFailure).toMatchObject({
      state: "downloaded",
      error: expect.stringMatching(/Windows didn't allow/i),
      installOnQuit: false,
    });
    expect(store.get("pendingInstallVersion", null)).toBe("0.5.8");
    expect(publishUpdateFailure).toHaveBeenCalledWith(
      "0.5.8",
      "install",
      expect.stringMatching(/Windows didn't allow/i),
    );

    cleanup();
    expect(handlers.size).toBe(0);
  });

  it("handles offline errors, corrupted downloads, and allows retrying", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const store = makeStore();
    const publishUpdateFailure = vi.fn();

    updater.checkForUpdates.mockRejectedValueOnce(new Error("net::ERR_INTERNET_DISCONNECTED"));

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: store,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
      notificationCenter: {
        publishUpdateReady: vi.fn(),
        publishUpdateFailure,
      },
    });

    const failedCheck = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(failedCheck.success).toBe(false);
    expect(failedCheck.error).toMatch(/internet connection/i);
    expect(publishUpdateFailure).toHaveBeenCalledWith(
      "0.5.7",
      "check",
      expect.stringMatching(/internet connection/i),
    );

    updater.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    const retryCheck = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(retryCheck.success).toBe(true);

    updater.downloadUpdate.mockRejectedValueOnce(new Error("sha512 checksum mismatch"));
    const failedDownload = await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());
    expect(failedDownload.success).toBe(false);
    expect(failedDownload.error).toMatch(/integrity/i);
    expect(publishUpdateFailure).toHaveBeenCalledWith(
      "0.5.8",
      "download",
      expect.stringMatching(/integrity/i),
    );

    updater.downloadUpdate.mockResolvedValueOnce(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);
    const retryDownload = await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());
    expect(retryDownload).toEqual({ success: true });
  });

  it("prevents installing updates during an active interview session", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockResolvedValue(["/tmp/veyra"]);

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
      isSessionActive: () => true,
    });

    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());
    const deferredInstall = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: false });
    expect(deferredInstall.success).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    const installResult = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(installResult.success).toBe(false);
    expect(installResult.error).toMatch(/interview session/i);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("supports channel switching, autoCheck persistence, and rejects invalid channels or destroyed senders", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const store = makeStore();

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: store,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: { VEYRA_UPDATE_FEED_URL: "https://updates.veyra.example/releases" },
    });

    expect(updater.setFeedURL).toHaveBeenCalledWith({
      provider: "generic",
      url: "https://updates.veyra.example/releases",
      channel: "latest",
    });

    const badChannel = await handlers.get(UPDATER_IPC_CHANNELS.SET_CHANNEL)!(makeEvent(), { channel: "nightly" });
    expect(badChannel.success).toBe(false);

    const betaRes = await handlers.get(UPDATER_IPC_CHANNELS.SET_CHANNEL)!(makeEvent(), { channel: "beta" });
    expect(betaRes).toEqual({ success: true });
    expect(updater.allowPrerelease).toBe(true);
    expect(updater.channel).toBe("beta");
    expect(updater.allowDowngrade).toBe(false);
    expect(updater.setFeedURL).toHaveBeenLastCalledWith({
      provider: "generic",
      url: "https://updates.veyra.example/releases",
      channel: "beta",
    });

    const stableRes = await handlers.get(UPDATER_IPC_CHANNELS.SET_CHANNEL)!(makeEvent(), { channel: "stable" });
    expect(stableRes).toEqual({ success: true });
    expect(updater.channel).toBe("latest");
    expect(updater.allowPrerelease).toBe(false);
    expect(updater.allowDowngrade).toBe(false);

    await handlers.get(UPDATER_IPC_CHANNELS.SET_AUTO_CHECK)!(makeEvent(), { enabled: false });
    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.channel).toBe("stable");
    expect(status.autoCheck).toBe(false);

    await expect(handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(true))).rejects.toThrow(/sender/);
    await expect(handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(false, true))).rejects.toThrow(/subframe/);
    await expect(handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(false, false, 99))).rejects.toThrow(/application window/);
    expect((await handlers.get(UPDATER_IPC_CHANNELS.SET_AUTO_CHECK)!(makeEvent(), { enabled: "false" })).success).toBe(false);
  });

  it("reports invalid update-feed configuration without changing the selected channel", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const store = makeStore();
    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: store,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: { VEYRA_UPDATE_FEED_URL: "http://updates.veyra.example/releases" },
    });

    const result = await handlers.get(UPDATER_IPC_CHANNELS.SET_CHANNEL)!(makeEvent(), { channel: "beta" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/update source address is invalid/i);
    expect(updater.channel).toBe("latest");
    expect(store.get("channel", "stable")).toBe("stable");
  });

  it("blocks update installation when active-session state cannot be determined", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockResolvedValue(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
      isSessionActive: () => {
        throw new Error("database unavailable");
      },
    });

    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());
    const result = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent());
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/could not be ruled out/i);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("rejects updater IPC when the application window is unavailable", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    registerUpdaterIpc({
      ipcMain,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    await expect(handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent())).rejects.toThrow(/window is unavailable/i);
  });

  it("checks and downloads in the background on startup without prompting or restarting", async () => {
    vi.useFakeTimers();
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();

    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockResolvedValue(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);

    const cleanup = registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: true,
      platform: "win32",
      env: {},
      startupDelayMs: 100,
      checkIntervalMs: 100_000,
    });

    await vi.advanceTimersByTimeAsync(150);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(updater.autoInstallOnAppQuit).toBe(false);
    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.state).toBe("downloaded");

    cleanup();
    vi.useRealTimers();
  });

  it("restores a postponed download and verifies installation only after relaunch", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const settings = makeStore();

    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockImplementation(async () => {
      updater.emit("update-downloaded", { version: "0.5.8" });
      return ["C:\\temp\\Veyra-Setup-0.5.8.exe"];
    });

    const firstCleanup = registerUpdaterIpc({
      mainWindow: window,
      ipcMain,
      updater,
      settingsStore: settings,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });
    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(), { force: true });
    await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: false });
    firstCleanup();

    const nextUpdater = new MockUpdater();
    nextUpdater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    nextUpdater.downloadUpdate.mockResolvedValue(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);
    const nextHandlers = makeIpcMain();
    const secondCleanup = registerUpdaterIpc({
      mainWindow: window,
      ipcMain: nextHandlers.ipcMain,
      updater: nextUpdater,
      settingsStore: settings,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });
    const restored = await nextHandlers.handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(restored).toMatchObject({ state: "downloaded", latestVersion: "0.5.8", installOnQuit: true });
    expect(nextUpdater.autoInstallOnAppQuit).toBe(true);

    await nextHandlers.handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(nextUpdater.quitAndInstall).toHaveBeenCalledWith(false, true);
    expect(settings.get("installingVersion", null)).toBe("0.5.8");
    secondCleanup();

    const relaunchedUpdater = new MockUpdater();
    const relaunchedHandlers = makeIpcMain();
    const relaunchedCleanup = registerUpdaterIpc({
      mainWindow: window,
      ipcMain: relaunchedHandlers.ipcMain,
      updater: relaunchedUpdater,
      settingsStore: settings,
      appVersion: "0.5.8",
      isPackaged: false,
      platform: "win32",
      env: {},
    });
    const installed = await relaunchedHandlers.handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(installed.state).toBe("installed");
    expect(installed.currentVersion).toBe("0.5.8");
    expect(relaunchedUpdater.autoInstallOnAppQuit).toBe(false);
    expect(settings.get("pendingInstallVersion", null)).toBe(null);
    relaunchedCleanup();
  });

  it("recovers a pending install after an interrupted restart and confirms only the installed version", async () => {
    const settings = makeStore({
      downloadedVersion: "0.5.8",
      downloadedChannel: "stable",
      installOnQuit: true,
      pendingInstallVersion: "0.5.8",
    });
    const interruptedUpdater = new MockUpdater();
    const interruptedHandlers = makeIpcMain();
    const interruptedCleanup = registerUpdaterIpc({
      mainWindow: makeWindow().window,
      ipcMain: interruptedHandlers.ipcMain,
      updater: interruptedUpdater,
      settingsStore: settings,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });
    const interrupted = await interruptedHandlers.handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(interrupted).toMatchObject({
      state: "downloaded",
      latestVersion: "0.5.8",
      installOnQuit: true,
      error: expect.stringMatching(/previous installation did not complete/i),
    });
    expect(interruptedUpdater.quitAndInstall).not.toHaveBeenCalled();
    interruptedCleanup();

    const relaunchedUpdater = new MockUpdater();
    const relaunchedHandlers = makeIpcMain();
    const relaunchedCleanup = registerUpdaterIpc({
      mainWindow: makeWindow().window,
      ipcMain: relaunchedHandlers.ipcMain,
      updater: relaunchedUpdater,
      settingsStore: settings,
      appVersion: "0.5.8",
      isPackaged: false,
      platform: "win32",
      env: {},
    });
    const installed = await relaunchedHandlers.handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(installed).toMatchObject({ state: "installed", currentVersion: "0.5.8" });
    expect(settings.get("pendingInstallVersion", null)).toBe(null);
    expect(settings.get("downloadedVersion", null)).toBe(null);
    expect(relaunchedUpdater.quitAndInstall).not.toHaveBeenCalled();
    relaunchedCleanup();
  });

  it("clears a queued install when the update feed confirms the release is no longer available", async () => {
    const settings = makeStore({
      downloadedVersion: "0.5.8",
      downloadedChannel: "stable",
      pendingInstallVersion: "0.5.8",
      installOnQuit: true,
    });
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: false,
      updateInfo: { version: "0.5.7", files: [] },
    });

    registerUpdaterIpc({
      mainWindow: window,
      ipcMain,
      updater,
      settingsStore: settings,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    const result = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(), { force: true });

    expect(result).toMatchObject({ success: true, data: { hasUpdate: false } });
    expect(settings.get("pendingInstallVersion", null)).toBe(null);
    expect(settings.get("installOnQuit", false)).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
  });

  it("bounds a hung startup check and prevents overlapping updater checks", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    let resolveCheck: ((value: { isUpdateAvailable: boolean; updateInfo: { version: string } }) => void) | undefined;
    updater.checkForUpdates.mockImplementation(
      () => new Promise((resolve) => { resolveCheck = resolve; }),
    );

    const cleanup = registerUpdaterIpc({
      mainWindow: window,
      ipcMain,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
      checkTimeoutMs: 5,
    });
    const timedOut = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(), { force: true });
    expect(timedOut).toMatchObject({ success: false, error: expect.stringMatching(/too long to respond/i) });
    const duplicate = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(), { force: true });
    expect(duplicate.error).toMatch(/still finishing/i);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    resolveCheck?.({ isUpdateAvailable: false, updateInfo: { version: "0.5.7" } });
    cleanup();
  });
});
