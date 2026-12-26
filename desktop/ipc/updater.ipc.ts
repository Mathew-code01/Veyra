// ============================================================================
// FILE: desktop/ipc/updater.ipc.ts
//
// PURPOSE:
// Main-process IPC handlers for the VEYRA desktop automatic updater.
// Uses electron-updater for cross-platform update management.
// ============================================================================

import { autoUpdater, type UpdateInfo, type ProgressInfo } from "electron-updater";
import { ipcMain, type IpcMain, type IpcMainInvokeEvent, app, type BrowserWindow, dialog } from "electron";
import Store from "electron-store";
import { compareReleaseVersions, isSupportedReleaseVersion } from "../services/update-policy";

import {
  UPDATER_IPC_CHANNELS,
  type UpdaterCheckRequest,
  type UpdaterDownloadRequest,
  type UpdaterInstallRequest,
  type UpdaterSetChannelRequest,
  type UpdaterSetAutoCheckRequest,
  type UpdaterProgressPayload,
} from "../../shared/contracts/updater.contract";
import type { UpdaterStatus, UpdateChannel, UpdaterCheckResult } from "../../shared/types/updater";

export interface UpdaterPlatformSupport {
  readonly supported: boolean;
  readonly unsupportedReason?: string;
}

export function getUpdaterPlatformSupport(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): UpdaterPlatformSupport {
  if (platform === "win32" && env.PORTABLE_EXECUTABLE_DIR) {
    return {
      supported: false,
      unsupportedReason:
        "Portable Windows builds update manually. Download the latest portable executable from VEYRA Releases.",
    };
  }
  if (platform === "linux" && !env.APPIMAGE) {
    return {
      supported: false,
      unsupportedReason:
        "DEB, RPM, and archive installations update manually or through your Linux distribution. AppImage installations can use in-app updates.",
    };
  }
  return { supported: true };
}

export function validateUpdateFeedUrl(rawUrl: string | undefined): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid VEYRA update feed URL.");
  }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
    throw new Error("Update feed URL must be a valid HTTPS URL without embedded credentials.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

export function formatUpdaterError(error: unknown, platform: NodeJS.Platform = process.platform): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown update error";
  const lower = raw.toLowerCase();

  if (
    lower.includes("enotfound") ||
    lower.includes("eai_again") ||
    lower.includes("econnrefused") ||
    lower.includes("etimedout") ||
    lower.includes("err_network") ||
    lower.includes("err_internet_disconnected") ||
    lower.includes("network")
  ) {
    return "Unable to reach the update server. Check your internet connection and try again.";
  }

  if (
    platform === "darwin" &&
    (lower.includes("code signature") || lower.includes("shipit") || lower.includes("codesign"))
  ) {
    return "In-app macOS updates require a signed and notarized build. Download the latest DMG from VEYRA Releases.";
  }

  if (lower.includes("sha512") || lower.includes("checksum") || lower.includes("digest") || lower.includes("integrity")) {
    return "The downloaded update failed integrity verification. Please retry the download.";
  }

  if (lower.includes("404") || lower.includes("cannot find latest") || lower.includes("no published versions")) {
    return "No compatible release metadata was found for this platform and channel yet.";
  }

  if (lower.includes("update feed url")) {
    return "The configured update server address is invalid. It must use HTTPS without embedded credentials.";
  }

  // Never surface raw updater/IPC/provider errors: they can contain paths,
  // server details or implementation messages. Known cases are mapped above.
  return "The update could not be completed. Check your connection and try again, or download the latest installer from VEYRA Releases.";
}

interface UpdaterState {
  state: UpdaterStatus["state"];
  latestVersion?: string;
  releaseNotes?: string;
  error?: string;
  progress?: UpdaterProgressPayload;
  channel: UpdateChannel;
  autoCheck: boolean;
  notifyOnUpdate: boolean;
  minimumSupportedVersion?: string;
  updateRequired: boolean;
  lastChecked?: string;
}

type UpdateInfoWithPolicy = UpdateInfo & {
  readonly minimumSupportedVersion?: unknown;
};

interface CheckBaseline {
  readonly state: UpdaterStatus["state"];
  readonly latestVersion?: string;
  readonly releaseNotes?: string;
  readonly progress?: UpdaterProgressPayload;
}

function canInstallDownloadedBaseline(
  baseline: CheckBaseline | undefined,
): baseline is CheckBaseline & { readonly state: "downloaded"; readonly latestVersion: string } {
  return baseline?.state === "downloaded" && typeof baseline.latestVersion === "string" && baseline.latestVersion.length > 0;
}

function currentTotalBytes(state: UpdaterState): number {
  // The download-progress listener mutates state.progress while downloadUpdate
  // awaits; a helper avoids stale control-flow narrowing after the reset.
  return state.progress?.totalBytes ?? 0;
}

export interface UpdaterLike {
  channel?: string;
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  logger: {
    info: (message: unknown) => void;
    warn: (message: unknown) => void;
    error: (message: unknown) => void;
  } | null;
  setFeedURL?: (options: { provider: "generic"; url: string; channel?: string }) => void;
  checkForUpdates: () => Promise<{ isUpdateAvailable?: boolean; updateInfo: UpdateInfo } | null>;
  downloadUpdate: () => Promise<string[]>;
  quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void;
  on: (event: string, listener: (...args: any[]) => void) => unknown;
  removeAllListeners: () => unknown;
}

export interface UpdaterStoreLike {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

export interface UpdaterDialogLike {
  showMessageBox: ((
    browserWindow: BrowserWindow,
    options: Electron.MessageBoxOptions,
  ) => Promise<Electron.MessageBoxReturnValue>) &
    ((options: Electron.MessageBoxOptions) => Promise<Electron.MessageBoxReturnValue>);
}

export interface RegisterUpdaterIpcOptions {
  readonly mainWindow?: BrowserWindow | null | (() => BrowserWindow | null);
  readonly ipcMain?: IpcMain;
  readonly updater?: UpdaterLike;
  readonly settingsStore?: UpdaterStoreLike;
  readonly dialog?: UpdaterDialogLike;
  readonly appVersion?: string;
  readonly isPackaged?: boolean;
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly isSessionActive?: () => boolean;
  readonly startupDelayMs?: number;
  readonly checkIntervalMs?: number;
}

function assertValidIpcSender(event: IpcMainInvokeEvent, expectedWindow?: BrowserWindow | null): void {
  if (!expectedWindow) {
    throw new Error("Veyra Updater IPC request rejected: the application window is unavailable.");
  }
  if (event.sender.isDestroyed()) {
    throw new Error("Veyra Updater IPC request rejected: sender is no longer available.");
  }
  if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Veyra Updater IPC request rejected: subframe senders are not allowed.");
  }
  if (expectedWindow.isDestroyed() || event.sender.id !== expectedWindow.webContents.id) {
    throw new Error("Veyra Updater IPC request rejected: sender is not the application window.");
  }
}

function isRequestObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toStatusSnapshot(
  currentVersion: string,
  support: UpdaterPlatformSupport,
  state: UpdaterState,
): UpdaterStatus {
  return {
    state: state.state,
    currentVersion,
    latestVersion: state.latestVersion,
    channel: state.channel,
    autoCheck: state.autoCheck,
    supported: support.supported,
    unsupportedReason: support.unsupportedReason,
    lastChecked: state.lastChecked,
    error: state.error,
    progress: state.progress,
    minimumSupportedVersion: state.minimumSupportedVersion,
    updateRequired: state.updateRequired,
  };
}

function broadcastState(
  mainWindow: BrowserWindow | null,
  currentVersion: string,
  support: UpdaterPlatformSupport,
  state: UpdaterState,
): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(
    UPDATER_IPC_CHANNELS.ON_STATE_CHANGE,
    toStatusSnapshot(currentVersion, support, state),
  );
}

function broadcastProgress(mainWindow: BrowserWindow | null, progress: UpdaterProgressPayload): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(UPDATER_IPC_CHANNELS.ON_DOWNLOAD_PROGRESS, progress);
}

export function registerUpdaterIpc(options: RegisterUpdaterIpcOptions = {}): () => void {
  const currentVersion = options.appVersion ?? app.getVersion();
  const isPackaged = options.isPackaged ?? app.isPackaged;
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const support = getUpdaterPlatformSupport(platform, env);
  const updater = options.updater ?? (autoUpdater as unknown as UpdaterLike);
  const dialogApi = options.dialog ?? dialog;
  const updaterSettings: UpdaterStoreLike =
    options.settingsStore ??
    (new Store<{ channel: UpdateChannel; autoCheck: boolean }>({ name: "updater-settings" }) as unknown as UpdaterStoreLike);

  const getMainWindow = (): BrowserWindow | null =>
    typeof options.mainWindow === "function" ? options.mainWindow() : options.mainWindow ?? null;
  const main = options.ipcMain ?? ipcMain;

  const initialChannel = updaterSettings.get<UpdateChannel>("channel", "stable");
  const state: UpdaterState = {
    state: "idle",
    channel: initialChannel === "beta" ? "beta" : "stable",
    autoCheck: updaterSettings.get<boolean>("autoCheck", true) !== false,
    notifyOnUpdate: true,
    minimumSupportedVersion: (() => {
      const saved = updaterSettings.get<string | null>("minimumSupportedVersion", null);
      return isSupportedReleaseVersion(saved) ? saved : undefined;
    })(),
    updateRequired: false,
  };
  state.updateRequired = state.minimumSupportedVersion
    ? compareReleaseVersions(currentVersion, state.minimumSupportedVersion) < 0
    : false;

  // Tracks state that existed before an in-flight check so periodic or manual
  // checks cannot erase a downloaded, install-ready update (or its progress).
  let activeCheckBaseline: CheckBaseline | undefined;

  updater.channel = state.channel === "beta" ? "beta" : "latest";
  let feedConfigurationError: string | undefined;
  try {
    const feedUrl = validateUpdateFeedUrl(env.VEYRA_UPDATE_FEED_URL ?? env.UPDATE_FEED_URL);
    if (feedUrl && updater.setFeedURL) {
      updater.setFeedURL({
        provider: "generic",
        url: feedUrl,
        channel: state.channel === "beta" ? "beta" : "latest",
      });
    }
  } catch (error) {
    feedConfigurationError = formatUpdaterError(error, platform);
  }

  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.allowPrerelease = state.channel === "beta";
  updater.allowDowngrade = false;
  updater.logger = {
    info: (msg) => console.info("[Updater]", msg),
    warn: (msg) => console.warn("[Updater]", msg),
    error: (msg) => console.error("[Updater]", msg),
  };

  const emitState = () => broadcastState(getMainWindow(), currentVersion, support, state);
  const activeSessionOrUnknown = (): boolean => {
    try {
      return options.isSessionActive?.() === true;
    } catch (error) {
      console.error("[Updater] Unable to verify whether an interview session is active; installation is blocked.", error);
      return true;
    }
  };

  const performUpdateCheck = async (): Promise<UpdaterCheckResult> => {
    if (!support.supported) {
      return { success: false, error: support.unsupportedReason };
    }
    if (feedConfigurationError) {
      state.state = "error";
      state.error = feedConfigurationError;
      emitState();
      return { success: false, error: feedConfigurationError };
    }
    if (state.state === "checking" || state.state === "downloading" || state.state === "installing") {
      return { success: false, error: "Update operation already in progress." };
    }

    activeCheckBaseline = {
      state: state.state,
      latestVersion: state.latestVersion,
      releaseNotes: state.releaseNotes,
      progress: state.progress,
    };
    const baseline = activeCheckBaseline;
    state.state = "checking";
    state.error = undefined;
    emitState();

    try {
      const result = await updater.checkForUpdates();

      if (result?.isUpdateAvailable && result.updateInfo.version && result.updateInfo.version !== currentVersion) {
        if (!isSupportedReleaseVersion(result.updateInfo.version)) {
          throw new Error("The release declares an unsupported version format.");
        }
        const minimumVersion = (result.updateInfo as UpdateInfoWithPolicy).minimumSupportedVersion;
        if (minimumVersion !== undefined && minimumVersion !== null) {
          if (
            !isSupportedReleaseVersion(minimumVersion) ||
            compareReleaseVersions(minimumVersion, result.updateInfo.version) > 0
          ) {
            throw new Error("The release contains an invalid minimum supported version policy.");
          }
          state.minimumSupportedVersion = minimumVersion;
        } else {
          state.minimumSupportedVersion = undefined;
        }
        state.updateRequired = state.minimumSupportedVersion
          ? compareReleaseVersions(currentVersion, state.minimumSupportedVersion) < 0
          : false;
        updaterSettings.set("minimumSupportedVersion", state.minimumSupportedVersion ?? null);
        const notes = typeof result.updateInfo.releaseNotes === "string" ? result.updateInfo.releaseNotes : undefined;
        const keepDownloaded =
          canInstallDownloadedBaseline(baseline) &&
          baseline.latestVersion === result.updateInfo.version;
        state.state = keepDownloaded ? "downloaded" : "available";
        state.latestVersion = result.updateInfo.version;
        state.releaseNotes = notes ?? (keepDownloaded ? baseline.releaseNotes : undefined);
        if (!keepDownloaded) state.progress = undefined;
        state.lastChecked = new Date().toISOString();
        emitState();

        return {
          success: true,
          data: {
            hasUpdate: true,
            latestVersion: result.updateInfo.version,
            currentVersion,
            releaseNotes: state.releaseNotes,
            releaseDate: result.updateInfo.releaseDate,
            downloadUrl: result.updateInfo.files?.[0]?.url,
            sizeBytes: result.updateInfo.files?.[0]?.size,
            minimumSupportedVersion: state.minimumSupportedVersion,
            updateRequired: state.updateRequired,
            downloaded: keepDownloaded || undefined,
          },
        };
      }

      state.lastChecked = new Date().toISOString();
      state.error = undefined;
      if (canInstallDownloadedBaseline(baseline)) {
        // A check that reports no newer version must not discard a package
        // that was already downloaded and verified for installation.
        state.state = "downloaded";
        state.latestVersion = baseline.latestVersion;
        state.releaseNotes = baseline.releaseNotes;
        state.progress = baseline.progress;
        emitState();

        return {
          success: true,
          data: {
            hasUpdate: true,
            latestVersion: baseline.latestVersion,
            currentVersion,
            releaseNotes: baseline.releaseNotes,
            minimumSupportedVersion: state.minimumSupportedVersion,
            updateRequired: state.updateRequired,
            downloaded: true,
          },
        };
      }

      state.state = "idle";
      state.latestVersion = undefined;
      state.releaseNotes = undefined;
      state.progress = undefined;
      emitState();

      return {
        success: true,
        data: {
          hasUpdate: false,
          latestVersion: currentVersion,
          currentVersion,
        },
      };
    } catch (error) {
      const errorMessage = formatUpdaterError(error, platform);
      state.lastChecked = new Date().toISOString();
      state.error = errorMessage;
      if (canInstallDownloadedBaseline(baseline)) {
        // A transient check failure (for example offline at startup) must not
        // turn a ready-to-install download into an unusable error state.
        state.state = "downloaded";
        state.latestVersion = baseline.latestVersion;
        state.releaseNotes = baseline.releaseNotes;
        state.progress = baseline.progress;
      } else {
        state.state = "error";
      }
      emitState();

      return { success: false, error: errorMessage };
    } finally {
      activeCheckBaseline = undefined;
    }
  };

  const performDownloadUpdate = async (): Promise<{ readonly success: boolean; readonly error?: string }> => {
    if (!support.supported) {
      return { success: false, error: support.unsupportedReason };
    }
    if (!state.latestVersion) {
      return { success: false, error: "No update available to download. Check for updates first." };
    }
    if (state.state === "downloading" || state.state === "installing") {
      return { success: false, error: "Update operation already in progress." };
    }
    if (state.state !== "available" && state.state !== "error") {
      return { success: false, error: "No update available to download. Check for updates first." };
    }

    state.state = "downloading";
    state.error = undefined;
    state.progress = undefined;
    emitState();

    try {
      await updater.downloadUpdate();
      const totalBytes = currentTotalBytes(state);
      state.state = "downloaded";
      state.progress = {
        percent: 100,
        bytesDownloaded: totalBytes,
        totalBytes,
        speedBytesPerSecond: 0,
        phase: "verifying",
      };
      emitState();
      return { success: true };
    } catch (error) {
      const errorMessage = formatUpdaterError(error, platform);
      state.state = "error";
      state.error = errorMessage;
      emitState();
      return { success: false, error: errorMessage };
    }
  };

  const performInstallUpdate = async (
    restartNow = true,
  ): Promise<{ readonly success: boolean; readonly error?: string }> => {
    if (state.state !== "downloaded") {
      return { success: false, error: "No downloaded update ready to install." };
    }
    if (activeSessionOrUnknown()) {
      return {
        success: false,
        error: "An interview session is active or could not be ruled out. Finish or pause the session before installing the update.",
      };
    }

    if (!restartNow) {
      updater.autoInstallOnAppQuit = true;
      emitState();
      return { success: true };
    }

    state.state = "installing";
    emitState();

    try {
      updater.quitAndInstall(false, true);
      state.state = "installed";
      emitState();
      return { success: true };
    } catch (error) {
      const errorMessage = formatUpdaterError(error, platform);
      state.state = "error";
      state.error = errorMessage;
      emitState();
      return { success: false, error: errorMessage };
    }
  };

  const showBox = async (boxOptions: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> => {
    const window = getMainWindow();
    return window ? dialogApi.showMessageBox(window, boxOptions) : dialogApi.showMessageBox(boxOptions);
  };

  const checkAndNotify = async (): Promise<void> => {
    const result = await performUpdateCheck();
    if (!result.success || !result.data?.hasUpdate || !state.notifyOnUpdate) return;
    if (activeSessionOrUnknown()) return;

    const downloadChoice = await showBox({
      type: "info",
      title: "VEYRA update available",
      message: result.data.updateRequired
        ? `VEYRA ${result.data.latestVersion} is required before starting another interview.`
        : `VEYRA ${result.data.latestVersion} is ready to download.`,
      detail: result.data.updateRequired
        ? `This version requires at least VEYRA ${result.data.minimumSupportedVersion}. Your current interview will not be interrupted.`
        : "The application will not restart until you choose to install the downloaded update.",
      buttons: ["Download update", "Later"],
      cancelId: 1,
      defaultId: 0,
    });
    if (downloadChoice.response !== 0) return;

    const downloadResult = await performDownloadUpdate();
    if (!downloadResult.success || activeSessionOrUnknown()) return;

    const installChoice = await showBox({
      type: "info",
      title: "VEYRA update ready",
      message: `VEYRA ${result.data.latestVersion} has been downloaded and verified.`,
      detail: "Restart VEYRA now to finish installing, or choose Later to install on quit.",
      buttons: ["Restart to install", "Later"],
      cancelId: 1,
      defaultId: 0,
    });

    await performInstallUpdate(installChoice.response === 0);
  };

  const handleCheckForUpdates = async (
    event: IpcMainInvokeEvent,
    request?: UpdaterCheckRequest,
  ): Promise<UpdaterCheckResult> => {
    assertValidIpcSender(event, getMainWindow());
    if (
      request !== undefined &&
      (!isRequestObject(request) ||
        Object.keys(request).some((key) => key !== "force") ||
        (request.force !== undefined && typeof request.force !== "boolean"))
    ) {
      return { success: false, error: "Invalid update check request." };
    }
    return performUpdateCheck();
  };

  const handleDownloadUpdate = async (
    event: IpcMainInvokeEvent,
    request?: UpdaterDownloadRequest,
  ): Promise<{ readonly success: boolean; readonly error?: string }> => {
    assertValidIpcSender(event, getMainWindow());
    if (
      request !== undefined &&
      (!isRequestObject(request) ||
        Object.keys(request).some((key) => key !== "version") ||
        (request.version !== undefined && typeof request.version !== "string"))
    ) {
      return { success: false, error: "Invalid update download request." };
    }
    if (request?.version !== undefined && request.version !== state.latestVersion) {
      return { success: false, error: "The requested update version is not the available release." };
    }
    return performDownloadUpdate();
  };

  const handleInstallUpdate = async (
    event: IpcMainInvokeEvent,
    request?: UpdaterInstallRequest,
  ): Promise<{ readonly success: boolean; readonly error?: string }> => {
    assertValidIpcSender(event, getMainWindow());
    if (
      request !== undefined &&
      (!isRequestObject(request) ||
        Object.keys(request).some((key) => key !== "restartNow") ||
        (request.restartNow !== undefined && typeof request.restartNow !== "boolean"))
    ) {
      return { success: false, error: "Invalid update installation request." };
    }
    const restartNow = request && typeof request.restartNow === "boolean" ? request.restartNow : true;
    return performInstallUpdate(restartNow);
  };

  const handleGetStatus = async (event: IpcMainInvokeEvent): Promise<UpdaterStatus> => {
    assertValidIpcSender(event, getMainWindow());
    return toStatusSnapshot(currentVersion, support, state);
  };

  const handleSetChannel = async (
    event: IpcMainInvokeEvent,
    request: UpdaterSetChannelRequest,
  ): Promise<{ readonly success: boolean; readonly error?: string }> => {
    assertValidIpcSender(event, getMainWindow());
    if (!isRequestObject(request) || Object.keys(request).some((key) => key !== "channel")) {
      return { success: false, error: "Invalid update channel request." };
    }

    if (request.channel !== "stable" && request.channel !== "beta") {
      return { success: false, error: "Invalid channel. Use 'stable' or 'beta'." };
    }
    if (state.state === "checking" || state.state === "downloading" || state.state === "installing") {
      return { success: false, error: "Wait for the current update operation to finish before changing channels." };
    }

    let feedUrl: string | undefined;
    try {
      feedUrl = validateUpdateFeedUrl(env.VEYRA_UPDATE_FEED_URL ?? env.UPDATE_FEED_URL);
    } catch (error) {
      return { success: false, error: formatUpdaterError(error, platform) };
    }

    try {
      if (feedUrl && updater.setFeedURL) {
        updater.setFeedURL({
          provider: "generic",
          url: feedUrl,
          channel: request.channel === "beta" ? "beta" : "latest",
        });
      }
    } catch (error) {
      return { success: false, error: formatUpdaterError(error, platform) };
    }

    // Switching channels invalidates any previously offered or downloaded
    // update state. electron-updater separately validates the cached file's
    // sha512 against the next channel's metadata before reusing it.
    state.channel = request.channel;
    state.state = "idle";
    state.latestVersion = undefined;
    state.releaseNotes = undefined;
    state.error = undefined;
    state.progress = undefined;
    updater.autoInstallOnAppQuit = false;
    updaterSettings.set("channel", request.channel);
    updater.channel = request.channel === "beta" ? "beta" : "latest";
    updater.allowPrerelease = request.channel === "beta";
    updater.allowDowngrade = false;

    emitState();
    return { success: true };
  };

  const handleSetAutoCheck = async (
    event: IpcMainInvokeEvent,
    request: UpdaterSetAutoCheckRequest,
  ): Promise<{ readonly success: boolean; readonly error?: string }> => {
    assertValidIpcSender(event, getMainWindow());
    if (
      !isRequestObject(request) ||
      Object.keys(request).some((key) => key !== "enabled") ||
      typeof request.enabled !== "boolean"
    ) {
      return { success: false, error: "Invalid automatic update check request." };
    }

    state.autoCheck = request.enabled === true;
    updaterSettings.set("autoCheck", state.autoCheck);

    emitState();
    return { success: true };
  };

  main.handle(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES, handleCheckForUpdates);
  main.handle(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE, handleDownloadUpdate);
  main.handle(UPDATER_IPC_CHANNELS.INSTALL_UPDATE, handleInstallUpdate);
  main.handle(UPDATER_IPC_CHANNELS.GET_STATUS, handleGetStatus);
  main.handle(UPDATER_IPC_CHANNELS.SET_CHANNEL, handleSetChannel);
  main.handle(UPDATER_IPC_CHANNELS.SET_AUTO_CHECK, handleSetAutoCheck);

  updater.on("update-available", (info: UpdateInfo) => {
    if (info?.version && info.version !== currentVersion && state.state === "checking") {
      const keepDownloaded =
        canInstallDownloadedBaseline(activeCheckBaseline) &&
        activeCheckBaseline.latestVersion === info.version;
      state.latestVersion = info.version;
      state.state = keepDownloaded ? "downloaded" : "available";
      if (!keepDownloaded) state.progress = undefined;
      emitState();
    }
  });

  updater.on("update-not-available", () => {
    if (state.state === "checking") {
      if (canInstallDownloadedBaseline(activeCheckBaseline)) {
        state.state = "downloaded";
        state.latestVersion = activeCheckBaseline.latestVersion;
        state.releaseNotes = activeCheckBaseline.releaseNotes;
        state.progress = activeCheckBaseline.progress;
      } else {
        state.latestVersion = undefined;
        state.state = "idle";
      }
      emitState();
    }
  });

  updater.on("update-downloaded", (info: UpdateInfo) => {
    state.state = "downloaded";
    if (info?.version) {
      state.latestVersion = info.version;
    }
    emitState();
  });

  updater.on("download-progress", (progress: ProgressInfo) => {
    const payload: UpdaterProgressPayload = {
      percent: progress.total > 0 ? Math.round((progress.transferred / progress.total) * 100) : 0,
      bytesDownloaded: progress.transferred,
      totalBytes: progress.total,
      speedBytesPerSecond: progress.bytesPerSecond,
      phase: "downloading",
    };
    state.progress = payload;
    broadcastProgress(getMainWindow(), payload);
  });

  updater.on("error", (error: Error) => {
    if (state.state !== "downloading" && state.state !== "installing" && state.state !== "checking") {
      state.error = formatUpdaterError(error, platform);
      if (state.state !== "downloaded") {
        state.state = "error";
      }
      emitState();
    }
  });

  const startupDelayMs = options.startupDelayMs ?? 15_000;
  const checkIntervalMs = options.checkIntervalMs ?? 6 * 60 * 60 * 1000;

  const startupCheck =
    isPackaged && support.supported && state.autoCheck
      ? setTimeout(() => void checkAndNotify(), startupDelayMs)
      : undefined;
  const periodicCheck =
    isPackaged && support.supported
      ? setInterval(() => {
          if (state.autoCheck) void checkAndNotify();
        }, checkIntervalMs)
      : undefined;

  return () => {
    if (startupCheck) clearTimeout(startupCheck);
    if (periodicCheck) clearInterval(periodicCheck);
    main.removeHandler(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES);
    main.removeHandler(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE);
    main.removeHandler(UPDATER_IPC_CHANNELS.INSTALL_UPDATE);
    main.removeHandler(UPDATER_IPC_CHANNELS.GET_STATUS);
    main.removeHandler(UPDATER_IPC_CHANNELS.SET_CHANNEL);
    main.removeHandler(UPDATER_IPC_CHANNELS.SET_AUTO_CHECK);
    updater.removeAllListeners();
  };
}
