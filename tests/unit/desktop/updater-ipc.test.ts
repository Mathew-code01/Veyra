import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { IpcMain, BrowserWindow } from "electron";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  app: { getVersion: () => "0.5.7", isPackaged: false },
  dialog: { showMessageBox: vi.fn() },
  shell: { openExternal: vi.fn(async () => undefined) },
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
  redactUpdaterErrorDetail,
  registerUpdaterIpc,
  validateUpdateFeedUrl,
  type UpdaterDialogLike,
  type UpdaterLike,
  type UpdaterStoreLike,
} from "../../../desktop/ipc/updater.ipc";
import {
  compareReleaseVersions,
  isBelowMinimumSupportedVersion,
  isSupportedReleaseVersion,
} from "../../../desktop/services/update-policy";
import { UPDATER_IPC_CHANNELS } from "../../../shared/contracts/updater.contract";
import { parseUpdateInfo } from "electron-updater/out/providers/Provider";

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

  it("preserves the custom minimumSupportedVersion field through electron-updater metadata parsing", () => {
    const yaml = [
      "version: 0.5.8",
      "files:",
      "  - url: Veyra-Setup-0.5.8.exe",
      "    sha512: abc123",
      "    size: 123",
      "path: Veyra-Setup-0.5.8.exe",
      "sha512: abc123",
      "releaseDate: '2026-12-26T00:00:00.000Z'",
      "minimumSupportedVersion: 0.5.7",
      "",
    ].join("\n");
    const parsed = parseUpdateInfo(
      yaml,
      "latest.yml",
      new URL("https://github.com/Mathew-code01/Veyra/releases/download/v0.5.8/latest.yml"),
    ) as unknown as { version?: string; minimumSupportedVersion?: string };
    expect(parsed.version).toBe("0.5.8");
    expect(parsed.minimumSupportedVersion).toBe("0.5.7");
  });

  it("formats offline, integrity, 404, and macOS signing errors cleanly", () => {
    expect(formatUpdaterError(new Error("getaddrinfo ENOTFOUND github.com"), "win32")).toMatch(/internet connection/i);
    expect(formatUpdaterError(new Error("sha512 checksum mismatch"), "win32")).toMatch(/integrity/i);
    expect(formatUpdaterError(new Error("HttpError: 404 Not Found"), "linux")).toMatch(/No compatible release/i);
    expect(formatUpdaterError(new Error("Could not get code signature for running application"), "darwin")).toMatch(/signed and notarized/i);
    expect(formatUpdaterError(new Error("Update feed URL must be HTTPS"), "win32")).toMatch(/HTTPS/);
    const unmapped = formatUpdaterError(new Error("SQLITE_ERROR at C:\\Users\\owner\\AppData\\updater.ts:42"), "win32");
    expect(unmapped).not.toMatch(/SQLITE|AppData|updater\.ts/i);
    expect(unmapped).toMatch(/update could not be completed/i);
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
    });

    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(updater.allowDowngrade).toBe(false);
    expect(updater.channel).toBe("latest");

    const checkResult = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent(), { force: true });
    expect(checkResult.success).toBe(true);
    expect(checkResult.data).toMatchObject({ hasUpdate: true, latestVersion: "0.5.8", currentVersion: "0.5.7" });

    const downloadResult = await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent(), { version: "0.5.8" });
    expect(downloadResult).toEqual({ success: true });
    expect(send).toHaveBeenCalledWith(UPDATER_IPC_CHANNELS.ON_DOWNLOAD_PROGRESS, expect.objectContaining({ percent: 50 }));

    // Defer install ("Later")
    const deferResult = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: false });
    expect(deferResult).toEqual({ success: true });
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    // Explicit restart to install
    const installResult = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(installResult).toEqual({ success: true });
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true);

    cleanup();
    expect(handlers.size).toBe(0);
  });

  it("handles offline errors, corrupted downloads, and allows retrying", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const store = makeStore();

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
    });

    const failedCheck = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(failedCheck.success).toBe(false);
    expect(failedCheck.error).toMatch(/internet connection/i);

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

  it("defaults prerelease builds to the beta channel unless the user saved a channel", async () => {
    const betaUpdater = new MockUpdater();
    const betaIpc = makeIpcMain();
    const betaWindow = makeWindow();
    registerUpdaterIpc({
      ipcMain: betaIpc.ipcMain,
      mainWindow: betaWindow.window,
      updater: betaUpdater,
      settingsStore: makeStore(),
      appVersion: "0.5.8-beta.3",
      isPackaged: true,
      platform: "win32",
      env: { VEYRA_UPDATE_FEED_URL: "https://updates.veyra.example/releases" },
    });
    expect(betaUpdater.channel).toBe("beta");
    expect(betaUpdater.allowPrerelease).toBe(true);
    expect(betaUpdater.setFeedURL).toHaveBeenCalledWith({
      provider: "generic",
      url: "https://updates.veyra.example/releases",
      channel: "beta",
    });
    const betaStatus = await betaIpc.handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(betaStatus.channel).toBe("beta");

    const explicitStableUpdater = new MockUpdater();
    registerUpdaterIpc({
      ipcMain: makeIpcMain().ipcMain,
      mainWindow: makeWindow().window,
      updater: explicitStableUpdater,
      settingsStore: makeStore({ channel: "stable" }),
      appVersion: "0.5.8-beta.3",
      isPackaged: true,
      platform: "win32",
      env: {},
    });
    expect(explicitStableUpdater.channel).toBe("latest");
    expect(explicitStableUpdater.allowPrerelease).toBe(false);

    const stableUpdater = new MockUpdater();
    registerUpdaterIpc({
      ipcMain: makeIpcMain().ipcMain,
      mainWindow: makeWindow().window,
      updater: stableUpdater,
      settingsStore: makeStore(),
      appVersion: "0.5.8",
      isPackaged: true,
      platform: "win32",
      env: {},
    });
    expect(stableUpdater.channel).toBe("latest");
    expect(stableUpdater.allowPrerelease).toBe(false);
  });

  it("validates Beta.3 updater metadata and version ordering for the Beta channel", () => {
    expect(compareReleaseVersions("0.5.8-beta.3", "0.5.8-beta.2")).toBeGreaterThan(0);
    const parsed = parseUpdateInfo(
      [
        "version: 0.5.8-beta.3",
        "files:",
        "  - url: Veyra-Setup-0.5.8-beta.3.exe",
        "    sha512: beta3sha512",
        "    size: 321",
        "path: Veyra-Setup-0.5.8-beta.3.exe",
        "sha512: beta3sha512",
        "releaseDate: '2026-12-29T00:00:00.000Z'",
        "",
      ].join("\n"),
      "beta.yml",
      new URL("https://github.com/Mathew-code01/Veyra/releases/download/v0.5.8-beta.3/beta.yml"),
    ) as unknown as {
      version?: string;
      path?: string;
      sha512?: string;
      files?: Array<{ url?: string; sha512?: string }>;
    };
    expect(parsed.version).toBe("0.5.8-beta.3");
    expect(parsed.path).toBe("Veyra-Setup-0.5.8-beta.3.exe");
    expect(parsed.sha512).toBe("beta3sha512");
    expect(parsed.files?.[0]?.sha512).toBe("beta3sha512");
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
    expect(result.error).toMatch(/HTTPS/);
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

  it("prompts on startup check when packaged and downloads only when user confirms dialog", async () => {
    vi.useFakeTimers();
    const updater = new MockUpdater();
    const { ipcMain } = makeIpcMain();
    const showMessageBox = vi
      .fn()
      .mockResolvedValueOnce({ response: 0, checkboxChecked: false })
      .mockResolvedValueOnce({ response: 1, checkboxChecked: false });
    const dialogApi = { showMessageBox } as unknown as UpdaterDialogLike;

    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockResolvedValue(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);

    const cleanup = registerUpdaterIpc({
      ipcMain,
      updater,
      dialog: dialogApi,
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
    expect(updater.autoInstallOnAppQuit).toBe(true);

    cleanup();
    vi.useRealTimers();
  });

  it("preserves a downloaded update and its progress across a later no-update check", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();

    updater.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockImplementationOnce(async () => {
      updater.emit("download-progress", { percent: 100, transferred: 100, total: 100, bytesPerSecond: 0 });
      updater.emit("update-downloaded", { version: "0.5.8" });
      return ["C:\\temp\\Veyra-Setup-0.5.8.exe"];
    });

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent(), { version: "0.5.8" });

    updater.checkForUpdates.mockImplementationOnce(async () => {
      const info = { version: "0.5.8", files: [] };
      updater.emit("update-not-available", info);
      return { isUpdateAvailable: false, updateInfo: info };
    });

    const recheck = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(recheck.success).toBe(true);
    expect(recheck.data).toMatchObject({
      hasUpdate: true,
      latestVersion: "0.5.8",
      downloaded: true,
      currentVersion: "0.5.7",
    });

    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.state).toBe("downloaded");
    expect(status.latestVersion).toBe("0.5.8");
    expect(status.progress).toMatchObject({ percent: 100, phase: "verifying" });

    const install = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(install).toEqual({ success: true });
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it("keeps a downloaded update ready to install after a transient check failure", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();

    updater.checkForUpdates
      .mockResolvedValueOnce({
        isUpdateAvailable: true,
        updateInfo: { version: "0.5.8", files: [] },
      })
      .mockRejectedValueOnce(new Error("net::ERR_INTERNET_DISCONNECTED"));
    updater.downloadUpdate.mockResolvedValueOnce(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());

    const failedCheck = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(failedCheck.success).toBe(false);
    expect(failedCheck.error).toMatch(/internet connection/i);

    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.state).toBe("downloaded");
    expect(status.latestVersion).toBe("0.5.8");
    expect(status.error).toMatch(/internet connection/i);

    const install = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(install).toEqual({ success: true });
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it("resets update state on channel switch and blocks installing a previous channel's download", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const store = makeStore();

    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockResolvedValue(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: store,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: false });
    expect(updater.autoInstallOnAppQuit).toBe(true);

    const switched = await handlers.get(UPDATER_IPC_CHANNELS.SET_CHANNEL)!(makeEvent(), { channel: "beta" });
    expect(switched).toEqual({ success: true });
    expect(store.get("channel", "stable")).toBe("beta");
    expect(updater.channel).toBe("beta");
    expect(updater.allowPrerelease).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(false);

    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.state).toBe("idle");
    expect(status.channel).toBe("beta");
    expect(status.latestVersion).toBeUndefined();
    expect(status.progress).toBeUndefined();

    const install = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(install.success).toBe(false);
    expect(install.error).toMatch(/No downloaded update ready to install/i);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("rejects channel changes while an update download is in progress", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    let resolveDownload: ((value: string[]) => void) | undefined;
    const downloadStarted = new Promise<void>((resolve) => {
      updater.downloadUpdate.mockImplementationOnce(
        () => new Promise<string[]>((innerResolve) => {
          resolveDownload = innerResolve;
          resolve();
        }),
      );
    });
    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    const pendingDownload = handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());
    await downloadStarted;

    const switched = await handlers.get(UPDATER_IPC_CHANNELS.SET_CHANNEL)!(makeEvent(), { channel: "beta" });
    expect(switched.success).toBe(false);
    expect(switched.error).toMatch(/current update operation/i);
    expect(updater.channel).toBe("latest");

    resolveDownload?.(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);
    expect(await pendingDownload).toEqual({ success: true });
  });

  it("applies and persists the published minimum supported version policy", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const store = makeStore();

    updater.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [], minimumSupportedVersion: "0.5.8" },
    } as never);

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: store,
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    const result = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      hasUpdate: true,
      minimumSupportedVersion: "0.5.8",
      updateRequired: true,
    });
    expect(store.get("minimumSupportedVersion", null)).toBe("0.5.8");

    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.minimumSupportedVersion).toBe("0.5.8");
    expect(status.updateRequired).toBe(true);
  });

  it("rejects a metadata minimum supported version newer than the offered release", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();

    updater.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [], minimumSupportedVersion: "0.5.9" },
    } as never);

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    const result = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/update could not be completed/i);
    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.state).toBe("error");
    expect(status.minimumSupportedVersion).toBeUndefined();
  });

  it("attaches redacted diagnostic references to failures and logs without paths or URLs", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    updater.checkForUpdates.mockRejectedValueOnce(
      new Error("network timeout reading https://user:secret@updates.example/feed at C:\\Users\\owner\\AppData\\cache"),
    );

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    const result = await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    expect(result.success).toBe(false);
    expect(result.failureKind).toBe("network");
    expect(result.failureStage).toBe("check");
    expect(result.diagnosticId).toMatch(/^UPD-[0-9A-F]{8}$/);
    expect(result.error).toMatch(/internet connection/i);

    const status = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(status.state).toBe("error");
    expect(status.failureKind).toBe("network");
    expect(status.failureStage).toBe("check");
    expect(status.diagnosticId).toBe(result.diagnosticId);

    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain(result.diagnosticId);
    expect(logged).not.toMatch(/owner|AppData|updates\.example|secret/i);
    expect(redactUpdaterErrorDetail("https://x.test/a token=abc")).not.toMatch(/x\.test|abc/);
    log.mockRestore();
  });

  it("keeps a downloaded update ready for retry after an install failure", async () => {
    const updater = new MockUpdater();
    const { ipcMain, handlers } = makeIpcMain();
    const { window } = makeWindow();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: "0.5.8", files: [] },
    });
    updater.downloadUpdate.mockResolvedValue(["C:\\temp\\Veyra-Setup-0.5.8.exe"]);
    updater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error("installer failed to launch");
    });

    registerUpdaterIpc({
      ipcMain,
      mainWindow: window,
      updater,
      settingsStore: makeStore(),
      appVersion: "0.5.7",
      isPackaged: false,
      platform: "win32",
      env: {},
    });

    await handlers.get(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES)!(makeEvent());
    await handlers.get(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE)!(makeEvent());

    const failed = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(failed.success).toBe(false);
    expect(failed.failureKind).toBe("install");
    expect(failed.failureStage).toBe("install");
    expect(failed.diagnosticId).toMatch(/^UPD-/);
    const failedStatus = await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent());
    expect(failedStatus.state).toBe("error");
    expect(failedStatus.installReady).toBe(true);

    const retried = await handlers.get(UPDATER_IPC_CHANNELS.INSTALL_UPDATE)!(makeEvent(), { restartNow: true });
    expect(retried.success).toBe(true);
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(2);
    expect((await handlers.get(UPDATER_IPC_CHANNELS.GET_STATUS)!(makeEvent())).state).toBe("installed");
    log.mockRestore();
  });
});
