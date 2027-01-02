// ============================================================================
// FILE: desktop/ipc/updater.ipc.ts
//
// PURPOSE:
// Main-process IPC handlers for the VEYRA desktop automatic updater.
// Uses electron-updater for cross-platform update management.
// ============================================================================

import { autoUpdater, type UpdateInfo, type ProgressInfo } from "electron-updater";
import { ipcMain, type IpcMain, type IpcMainInvokeEvent, app, type BrowserWindow } from "electron";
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
import type { NotificationCenter } from "../main/notificationCenter";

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

  if (lower.includes("timed out") || lower.includes("timeout")) {
    return "The update server took too long to respond. Check your internet connection and try again.";
  }

  if (lower.includes("update feed url") || lower.includes("https url")) {
    return "The update source address is invalid. Check the update configuration and try again.";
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

  if (
    lower.includes("enospc") ||
    lower.includes("disk full") ||
    lower.includes("not enough space") ||
    lower.includes("insufficient space")
  ) {
    return "There isn't enough free space to complete the update. Free up space and try again.";
  }

  if (
    lower.includes("eacces") ||
    lower.includes("eperm") ||
    lower.includes("access is denied") ||
    lower.includes("permission denied")
  ) {
    return "Windows didn't allow the update installer to start. Close VEYRA and try again, or download the official installer.";
  }

  if (
    lower.includes("unsupported version") ||
    lower.includes("invalid minimum supported version") ||
    lower.includes("invalid version format")
  ) {
    return "The update release information is invalid or incompatible with this version of VEYRA. No update was installed.";
  }

  if (lower.includes("404") || lower.includes("cannot find latest") || lower.includes("no published versions")) {
    return "No compatible release metadata was found for this platform and channel yet.";
  }

  return "VEYRA couldn't complete the update. Check Update settings and retry; no successful installation has been confirmed.";
}

interface UpdaterState {
  state: UpdaterStatus["state"];
  latestVersion?: string;
  releaseNotes?: string;
  error?: string;
  progress?: UpdaterProgressPayload;
  channel: UpdateChannel;
  autoCheck: boolean;
  minimumSupportedVersion?: string;
  updateRequired: boolean;
  lastChecked?: string;
  installOnQuit: boolean;
}

type UpdateInfoWithPolicy = UpdateInfo & {
  readonly minimumSupportedVersion?: unknown;
};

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

export interface RegisterUpdaterIpcOptions {
  readonly mainWindow?: BrowserWindow | null | (() => BrowserWindow | null);
  readonly ipcMain?: IpcMain;
  readonly updater?: UpdaterLike;
  readonly settingsStore?: UpdaterStoreLike;
  readonly appVersion?: string;
  readonly isPackaged?: boolean;
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly isSessionActive?: () => boolean;
  readonly notificationCenter?: Pick<
    NotificationCenter,
    "publishUpdateReady" | "publishUpdateFailure"
  >;
  readonly startupDelayMs?: number;
  readonly checkIntervalMs?: number;
  readonly checkTimeoutMs?: number;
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
    releaseNotes: state.releaseNotes,
    channel: state.channel,
    autoCheck: state.autoCheck,
    supported: support.supported,
    unsupportedReason: support.unsupportedReason,
    lastChecked: state.lastChecked,
    error: state.error,
    progress: state.progress,
    minimumSupportedVersion: state.minimumSupportedVersion,
    updateRequired: state.updateRequired,
    installOnQuit: state.installOnQuit,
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
    installOnQuit: updaterSettings.get<boolean>("installOnQuit", false),
    minimumSupportedVersion: (() => {
      const saved = updaterSettings.get<string | null>("minimumSupportedVersion", null);
      return isSupportedReleaseVersion(saved) ? saved : undefined;
    })(),
    updateRequired: false,
  };
  const storedDownloadVersion = updaterSettings.get<string | null>("downloadedVersion", null);
  const storedDownloadChannel = updaterSettings.get<UpdateChannel | null>("downloadedChannel", null);
  const storedInstallVersion = updaterSettings.get<string | null>("installingVersion", null);
  const storedPendingInstallVersion = updaterSettings.get<string | null>("pendingInstallVersion", null);
  const storedLastInstalledVersion = updaterSettings.get<string | null>("lastInstalledVersion", null);
  const storedLastChecked = updaterSettings.get<string | null>("lastCheckedAt", null);
  const storedLastCheckedChannel = updaterSettings.get<UpdateChannel | null>("lastCheckedChannel", null);
  const storedLatestVersion = updaterSettings.get<string | null>("latestVersion", null);
  const storedReleaseNotes = updaterSettings.get<string | null>("releaseNotes", null);
  if (storedLastChecked && Number.isFinite(Date.parse(storedLastChecked))) {
    state.lastChecked = storedLastChecked;
  }
  if (
    (isSupportedReleaseVersion(storedPendingInstallVersion) &&
      storedPendingInstallVersion === currentVersion) ||
    (isSupportedReleaseVersion(storedInstallVersion) && storedInstallVersion === currentVersion) ||
    (isSupportedReleaseVersion(storedDownloadVersion) && storedDownloadVersion === currentVersion) ||
    storedLastInstalledVersion === currentVersion
  ) {
    state.state = "installed";
    state.latestVersion = currentVersion;
    updaterSettings.set("lastInstalledVersion", currentVersion);
    updaterSettings.set("installingVersion", null);
    updaterSettings.set("pendingInstallVersion", null);
    updaterSettings.set("downloadedVersion", null);
    updaterSettings.set("downloadedChannel", null);
    updaterSettings.set("installOnQuit", false);
    state.installOnQuit = false;
  } else if (
    storedDownloadVersion &&
    isSupportedReleaseVersion(storedDownloadVersion) &&
    (!storedDownloadChannel || storedDownloadChannel === state.channel)
  ) {
    state.state = "downloaded";
    state.latestVersion = storedDownloadVersion;
    state.error =
      storedPendingInstallVersion === storedDownloadVersion ||
      storedInstallVersion === storedDownloadVersion
        ? "The previous installation did not complete. The downloaded update is still available; try restarting again."
        : undefined;
  } else if (
    storedLatestVersion &&
    isSupportedReleaseVersion(storedLatestVersion) &&
    compareReleaseVersions(storedLatestVersion, currentVersion) > 0 &&
    storedLastCheckedChannel === state.channel
  ) {
    state.state = "available";
    state.latestVersion = storedLatestVersion;
    state.releaseNotes = storedReleaseNotes ?? undefined;
  } else {
    updaterSettings.set("downloadedVersion", null);
    updaterSettings.set("downloadedChannel", null);
    updaterSettings.set("pendingInstallVersion", null);
    updaterSettings.set("installOnQuit", false);
    state.installOnQuit = false;
  }
  state.updateRequired = state.minimumSupportedVersion
    ? compareReleaseVersions(currentVersion, state.minimumSupportedVersion) < 0
    : false;
  if (state.state === "downloaded" && state.latestVersion) {
    options.notificationCenter?.publishUpdateReady(state.latestVersion);
  }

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
  updater.autoInstallOnAppQuit = state.installOnQuit;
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

  let activeCheck: Promise<{ isUpdateAvailable?: boolean; updateInfo: UpdateInfo } | null> | undefined;
  let activeCheckTimedOut = false;
  let providerCheckCompleted = false;
  let providerHasUpdateInfo = false;
  let downloadedUpdateReady = false;

  const performUpdateCheck = async (force = false): Promise<UpdaterCheckResult> => {
    if (!support.supported) {
      return { success: false, error: support.unsupportedReason };
    }
    if (feedConfigurationError) {
      state.state = "error";
      state.error = feedConfigurationError;
      emitState();
      return { success: false, error: feedConfigurationError };
    }
    if (state.state === "downloaded" && state.latestVersion && providerCheckCompleted) {
      return {
        success: true,
        data: {
          hasUpdate: true,
          downloaded: true,
          latestVersion: state.latestVersion,
          currentVersion,
          releaseNotes: state.releaseNotes,
          minimumSupportedVersion: state.minimumSupportedVersion,
          updateRequired: state.updateRequired,
        },
      };
    }
    if (activeCheck) {
      return {
        success: false,
        error: activeCheckTimedOut
          ? "The previous update check is still finishing. Please retry shortly."
          : "An update check is already in progress.",
      };
    }
    if (state.state === "checking" || state.state === "downloading" || state.state === "installing") {
      return { success: false, error: "Update operation already in progress." };
    }
    const checkedAt = state.lastChecked ? Date.parse(state.lastChecked) : Number.NaN;
    if (
      !force &&
      providerCheckCompleted &&
      Number.isFinite(checkedAt) &&
      Date.now() - checkedAt < checkIntervalMs &&
      updaterSettings.get<string | null>("lastCheckedChannel", null) === state.channel
    ) {
      return {
        success: true,
        data: {
          hasUpdate: state.state === "available" && Boolean(state.latestVersion),
          latestVersion: state.latestVersion ?? currentVersion,
          currentVersion,
          releaseNotes: state.releaseNotes,
          minimumSupportedVersion: state.minimumSupportedVersion,
          updateRequired: state.updateRequired,
        },
      };
    }

    state.state = "checking";
    state.error = undefined;
    emitState();

    try {
      const checkPromise = updater.checkForUpdates();
      activeCheck = checkPromise;
      activeCheckTimedOut = false;
      void checkPromise.finally(() => {
        if (activeCheck === checkPromise) {
          activeCheck = undefined;
          activeCheckTimedOut = false;
        }
      }).catch(() => undefined);
      let checkTimer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        checkTimer = setTimeout(() => {
          activeCheckTimedOut = true;
          reject(new Error("Update check timed out."));
        }, options.checkTimeoutMs ?? 30_000);
      });
      let result: Awaited<typeof checkPromise>;
      try {
        result = await Promise.race([checkPromise, timeout]);
      } finally {
        if (checkTimer) clearTimeout(checkTimer);
      }
      providerCheckCompleted = true;
      providerHasUpdateInfo = result?.isUpdateAvailable === true;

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
        state.state = "available";
        state.latestVersion = result.updateInfo.version;
        state.releaseNotes = notes;
        state.lastChecked = new Date().toISOString();
        updaterSettings.set("lastCheckedAt", state.lastChecked);
        updaterSettings.set("lastCheckedChannel", state.channel);
        updaterSettings.set("latestVersion", state.latestVersion);
        updaterSettings.set("releaseNotes", state.releaseNotes ?? null);
        emitState();

        return {
          success: true,
          data: {
            hasUpdate: true,
            latestVersion: result.updateInfo.version,
            currentVersion,
            releaseNotes: notes,
            releaseDate: result.updateInfo.releaseDate,
            downloadUrl: result.updateInfo.files?.[0]?.url,
            sizeBytes: result.updateInfo.files?.[0]?.size,
            minimumSupportedVersion: state.minimumSupportedVersion,
            updateRequired: state.updateRequired,
          },
        };
      }

      state.state = "idle";
      state.latestVersion = undefined;
      state.releaseNotes = undefined;
      state.progress = undefined;
      state.lastChecked = new Date().toISOString();
      updaterSettings.set("lastCheckedAt", state.lastChecked);
      updaterSettings.set("lastCheckedChannel", state.channel);
      updaterSettings.set("latestVersion", null);
      updaterSettings.set("releaseNotes", null);
      providerCheckCompleted = false;
      providerHasUpdateInfo = false;
      downloadedUpdateReady = false;
      updaterSettings.set("downloadedVersion", null);
      updaterSettings.set("downloadedChannel", null);
      updaterSettings.set("pendingInstallVersion", null);
      updaterSettings.set("installOnQuit", false);
      state.installOnQuit = false;
      updater.autoInstallOnAppQuit = false;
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
      state.state = "error";
      state.error = errorMessage;
      state.lastChecked = new Date().toISOString();
      options.notificationCenter?.publishUpdateFailure(
        state.latestVersion ?? currentVersion,
        "check",
        errorMessage,
      );
      emitState();

      return { success: false, error: errorMessage };
    }
  };

  const performDownloadUpdate = async (): Promise<{ readonly success: boolean; readonly error?: string }> => {
    if (!support.supported) {
      return { success: false, error: support.unsupportedReason };
    }
    if (state.state === "downloaded" && state.latestVersion && downloadedUpdateReady) {
      return { success: true };
    }
    if (!providerHasUpdateInfo) {
      const check = await performUpdateCheck(true);
      if (!check.success || !check.data?.hasUpdate) {
        return { success: false, error: check.error ?? "No update is currently available to download." };
      }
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
    emitState();

    try {
      await updater.downloadUpdate();
      state.state = "downloaded";
      downloadedUpdateReady = true;
      state.error = undefined;
      state.installOnQuit = updaterSettings.get<boolean>("installOnQuit", false);
      updaterSettings.set("downloadedVersion", state.latestVersion);
      updaterSettings.set("downloadedChannel", state.channel);
      updaterSettings.set("releaseNotes", state.releaseNotes ?? null);
      updaterSettings.set("installingVersion", null);
      state.progress = {
        percent: 100,
        bytesDownloaded: state.progress?.totalBytes ?? 0,
        totalBytes: state.progress?.totalBytes ?? 0,
        speedBytesPerSecond: 0,
        phase: "verifying",
      };
      emitState();
      return { success: true };
    } catch (error) {
      const errorMessage = formatUpdaterError(error, platform);
      state.state = "error";
      state.error = errorMessage;
      options.notificationCenter?.publishUpdateFailure(
        state.latestVersion ?? currentVersion,
        "download",
        errorMessage,
      );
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
    if (!downloadedUpdateReady) {
      const check = await performUpdateCheck(true);
      if (!check.success || !check.data?.hasUpdate) {
        return {
          success: false,
          error: check.error ?? "The downloaded update could not be verified. Check again before restarting.",
        };
      }
      if (state.state !== "downloaded") {
        const download = await performDownloadUpdate();
        if (!download.success) return download;
      }
      if (!downloadedUpdateReady) {
        return { success: false, error: "The update package is not ready to install. Retry the download." };
      }
    }

    if (!restartNow) {
      state.installOnQuit = true;
      updaterSettings.set("installOnQuit", true);
      updaterSettings.set("pendingInstallVersion", state.latestVersion);
      updater.autoInstallOnAppQuit = true;
      emitState();
      return { success: true };
    }

    if (activeSessionOrUnknown()) {
      return {
        success: false,
        error: "An interview session is active or could not be ruled out. Finish or pause the session before installing the update.",
      };
    }

    state.state = "installing";
    state.error = undefined;
    state.installOnQuit = false;
    updaterSettings.set("installOnQuit", false);
    updaterSettings.set("installingVersion", state.latestVersion ?? null);
    updaterSettings.set("pendingInstallVersion", state.latestVersion ?? null);
    updater.autoInstallOnAppQuit = false;
    emitState();

    try {
      updater.quitAndInstall(false, true);
      return { success: true };
    } catch (error) {
      const errorMessage = formatUpdaterError(error, platform);
      state.state = "downloaded";
      state.error = errorMessage;
      updaterSettings.set("installingVersion", null);
      updaterSettings.set("pendingInstallVersion", null);
      options.notificationCenter?.publishUpdateFailure(
        state.latestVersion ?? currentVersion,
        "install",
        errorMessage,
      );
      emitState();
      return { success: false, error: errorMessage };
    }
  };

  const checkAndDownloadInBackground = async (): Promise<void> => {
    const result = await performUpdateCheck();
    if (result.success && result.data?.hasUpdate && state.state === "available") {
      await performDownloadUpdate();
    }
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
    return performUpdateCheck(request?.force === true);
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
    if (state.state === "downloaded" && request.channel !== state.channel) {
      return { success: false, error: "Install the already-downloaded update before changing release channels." };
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

    state.channel = request.channel;
    state.latestVersion = undefined;
    state.releaseNotes = undefined;
    state.error = undefined;
    state.lastChecked = undefined;
    updaterSettings.set("lastCheckedAt", null);
    updaterSettings.set("lastCheckedChannel", null);
    updaterSettings.set("latestVersion", null);
    updaterSettings.set("releaseNotes", null);
    if (state.state === "available" || state.state === "error") {
      state.state = "idle";
    }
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
      providerCheckCompleted = true;
      providerHasUpdateInfo = true;
      state.latestVersion = info.version;
      state.releaseNotes = typeof info.releaseNotes === "string" ? info.releaseNotes : undefined;
      state.state = "available";
      emitState();
    }
  });

  updater.on("update-not-available", () => {
    if (state.state === "checking") {
      providerCheckCompleted = true;
      providerHasUpdateInfo = false;
      state.latestVersion = undefined;
      state.releaseNotes = undefined;
      state.state = "idle";
      emitState();
    }
  });

  updater.on("update-downloaded", (info: UpdateInfo) => {
    providerCheckCompleted = true;
    providerHasUpdateInfo = true;
    downloadedUpdateReady = true;
    state.state = "downloaded";
    if (info?.version) {
      state.latestVersion = info.version;
    }
    if (typeof info?.releaseNotes === "string") {
      state.releaseNotes = info.releaseNotes;
    }
    state.error = undefined;
    updaterSettings.set("downloadedVersion", state.latestVersion ?? null);
    updaterSettings.set("downloadedChannel", state.channel);
    updaterSettings.set("releaseNotes", state.releaseNotes ?? null);
    updaterSettings.set("installingVersion", null);
    if (state.latestVersion) {
      options.notificationCenter?.publishUpdateReady(state.latestVersion);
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
    emitState();
  });

  updater.on("error", (error: Error) => {
    if (state.state === "installing") {
      state.state = "downloaded";
      state.error = formatUpdaterError(error, platform);
      updaterSettings.set("installingVersion", null);
      options.notificationCenter?.publishUpdateFailure(
        state.latestVersion ?? currentVersion,
        "install",
        state.error,
      );
      emitState();
      return;
    }
    if (state.state !== "downloading" && state.state !== "checking") {
      state.state = "error";
      state.error = formatUpdaterError(error, platform);
      emitState();
    }
  });

  const startupDelayMs = options.startupDelayMs ?? 15_000;
  const checkIntervalMs = options.checkIntervalMs ?? 6 * 60 * 60 * 1000;

  const startupCheck =
    isPackaged && support.supported && (state.autoCheck || state.state === "downloaded")
      ? setTimeout(() => {
          if (state.autoCheck || state.state === "downloaded") {
            void checkAndDownloadInBackground();
          }
        }, startupDelayMs)
      : undefined;
  const periodicCheck =
    isPackaged && support.supported
      ? setInterval(() => {
          if (state.autoCheck) void checkAndDownloadInBackground();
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
