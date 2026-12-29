// ============================================================================
// FILE: desktop/ipc/updater.ipc.ts
//
// PURPOSE:
// Main-process IPC handlers for the VEYRA desktop automatic updater.
// Uses electron-updater for cross-platform update management.
// ============================================================================

import { autoUpdater, type UpdateInfo, type ProgressInfo } from "electron-updater";
import { ipcMain, type IpcMain, type IpcMainInvokeEvent, app, type BrowserWindow, dialog, shell } from "electron";
import { randomUUID } from "node:crypto";
import Store from "electron-store";
import { compareReleaseVersions, isSupportedReleaseVersion } from "../services/update-policy";
import { isPrereleaseVersion } from "../../shared/utils/version";

import {
  UPDATER_IPC_CHANNELS,
  type UpdaterCheckRequest,
  type UpdaterDownloadRequest,
  type UpdaterInstallRequest,
  type UpdaterSetChannelRequest,
  type UpdaterSetAutoCheckRequest,
  type UpdaterProgressPayload,
} from "../../shared/contracts/updater.contract";
import type {
  UpdaterActionResult,
  UpdaterStatus,
  UpdaterFailureKind,
  UpdaterFailureStage,
  UpdateChannel,
  UpdaterCheckResult,
} from "../../shared/types/updater";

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

export interface ClassifiedUpdaterError {
  readonly message: string;
  readonly kind: UpdaterFailureKind;
}

/**
 * Redacts URLs, filesystem paths, and credential-like values from an updater
 * error before it is written to local diagnostics. Raw updater errors can
 * include local usernames and feed addresses and must never be exposed in UI.
 */
export function redactUpdaterErrorDetail(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown update error";
  return raw
    .replace(/https?:\/\/[^\s"']+/gi, "[url]")
    .replace(/(?:[A-Za-z]:\\|\/)[^\s"']+/g, "[path]")
    .replace(/\b(token|secret|password|key|authorization)\s*[=:]\s*[^\s,;]+/gi, "$1=[redacted]")
    .slice(0, 240);
}

export function classifyUpdaterError(
  error: unknown,
  platform: NodeJS.Platform = process.platform,
  stage: UpdaterFailureStage = "check",
): ClassifiedUpdaterError {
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
    return { kind: "network", message: "Unable to reach the update server. Check your internet connection and try again." };
  }

  if (
    platform === "darwin" &&
    (lower.includes("code signature") || lower.includes("shipit") || lower.includes("codesign"))
  ) {
    return {
      kind: "signing",
      message: "In-app macOS updates require a signed and notarized build. Download the latest DMG from VEYRA Releases.",
    };
  }

  if (lower.includes("sha512") || lower.includes("checksum") || lower.includes("digest") || lower.includes("integrity")) {
    return { kind: "integrity", message: "The downloaded update failed integrity verification. Please retry the download." };
  }

  if (lower.includes("404") || lower.includes("cannot find latest") || lower.includes("no published versions")) {
    return {
      kind: "no-compatible-release",
      message: "No compatible release metadata was found for this platform and channel yet.",
    };
  }

  if (lower.includes("update feed url")) {
    return {
      kind: "configuration",
      message: "The configured update server address is invalid. It must use HTTPS without embedded credentials.",
    };
  }

  // Never surface raw updater/IPC/provider errors: they can contain paths,
  // server details or implementation messages. Known cases are mapped above.
  return {
    kind: stage === "download" ? "download" : stage === "install" ? "install" : "check",
    message: "The update could not be completed. Check your connection and try again, or download the latest installer from VEYRA Releases.",
  };
}

export function formatUpdaterError(error: unknown, platform: NodeJS.Platform = process.platform): string {
  return classifyUpdaterError(error, platform, "check").message;
}

const RELEASES_URL = "https://github.com/Mathew-code01/Veyra/releases";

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
  failureKind?: UpdaterFailureKind;
  failureStage?: UpdaterFailureStage;
  diagnosticId?: string;
  installReady: boolean;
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
    ...(state.failureKind ? { failureKind: state.failureKind } : {}),
    ...(state.failureStage ? { failureStage: state.failureStage } : {}),
    ...(state.diagnosticId ? { diagnosticId: state.diagnosticId } : {}),
    installReady: state.installReady,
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

  // Pre-release builds default to the Beta channel when the user has not
  // chosen one explicitly, so a fresh Beta install can discover beta*.yml.
  // An explicit saved choice ("stable" or "beta") is always respected.
  const savedChannel = updaterSettings.get<UpdateChannel | null>("channel", null);
  const defaultChannel: UpdateChannel = isPrereleaseVersion(currentVersion)
    ? "beta"
    : "stable";
  const initialChannel: UpdateChannel =
    savedChannel === "beta" || savedChannel === "stable"
      ? savedChannel
      : defaultChannel;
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
    installReady: false,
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
  const clearFailure = () => {
    state.error = undefined;
    state.failureKind = undefined;
    state.failureStage = undefined;
    state.diagnosticId = undefined;
  };
  const recordFailure = (
    stage: UpdaterFailureStage,
    error: unknown,
  ): { readonly message: string; readonly failureKind: UpdaterFailureKind; readonly diagnosticId: string; readonly failureStage: UpdaterFailureStage } => {
    const classified = classifyUpdaterError(error, platform, stage);
    const diagnosticId = `UPD-${randomUUID().slice(0, 8).toUpperCase()}`;
    state.error = classified.message;
    state.failureKind = classified.kind;
    state.failureStage = stage;
    state.diagnosticId = diagnosticId;
    // Log only redacted details under the diagnostic ID. Support can correlate
    // the UI reference with these local logs without exposing paths or URLs.
    console.error(
      `[Updater] diagnostic=${diagnosticId} stage=${stage} category=${classified.kind} detail=${redactUpdaterErrorDetail(error)}`,
    );
    return {
      message: classified.message,
      failureKind: classified.kind,
      diagnosticId,
      failureStage: stage,
    };
  };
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
      state.installReady = false;
      const failure = recordFailure("check", new Error(feedConfigurationError));
      emitState();
      return {
        success: false,
        error: failure.message,
        failureKind: failure.failureKind,
        failureStage: failure.failureStage,
        diagnosticId: failure.diagnosticId,
      };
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
    clearFailure();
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
        state.installReady = keepDownloaded;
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
        state.installReady = true;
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
      state.installReady = false;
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
      state.lastChecked = new Date().toISOString();
      const failure = recordFailure("check", error);
      if (canInstallDownloadedBaseline(baseline)) {
        // A transient check failure (for example offline at startup) must not
        // turn a ready-to-install download into an unusable error state.
        state.state = "downloaded";
        state.installReady = true;
        state.latestVersion = baseline.latestVersion;
        state.releaseNotes = baseline.releaseNotes;
        state.progress = baseline.progress;
      } else {
        state.state = "error";
        state.installReady = false;
      }
      emitState();

      return {
        success: false,
        error: failure.message,
        failureKind: failure.failureKind,
        failureStage: failure.failureStage,
        diagnosticId: failure.diagnosticId,
      };
    } finally {
      activeCheckBaseline = undefined;
    }
  };

  const performDownloadUpdate = async (): Promise<UpdaterActionResult> => {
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
    state.installReady = false;
    clearFailure();
    state.progress = undefined;
    emitState();

    try {
      await updater.downloadUpdate();
      const totalBytes = currentTotalBytes(state);
      state.state = "downloaded";
      state.installReady = true;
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
      const failure = recordFailure("download", error);
      state.state = "error";
      state.installReady = false;
      emitState();
      return {
        success: false,
        error: failure.message,
        failureKind: failure.failureKind,
        failureStage: failure.failureStage,
        diagnosticId: failure.diagnosticId,
      };
    }
  };

  const performInstallUpdate = async (
    restartNow = true,
  ): Promise<UpdaterActionResult> => {
    if (!state.installReady && state.state !== "downloaded") {
      return { success: false, error: "No downloaded update ready to install." };
    }
    if (state.state === "installing") {
      return { success: false, error: "Update installation is already in progress." };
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
    clearFailure();
    emitState();

    try {
      updater.quitAndInstall(false, true);
      state.state = "installed";
      state.installReady = false;
      emitState();
      return { success: true };
    } catch (error) {
      const failure = recordFailure("install", error);
      // Keep the verified package marked ready so the user can retry the
      // installation without downloading it again.
      state.state = "error";
      emitState();
      return {
        success: false,
        error: failure.message,
        failureKind: failure.failureKind,
        failureStage: failure.failureStage,
        diagnosticId: failure.diagnosticId,
      };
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
  ): Promise<UpdaterActionResult> => {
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
  ): Promise<UpdaterActionResult> => {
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
    clearFailure();
    state.progress = undefined;
    state.installReady = false;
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

  const handleOpenReleases = async (event: IpcMainInvokeEvent): Promise<UpdaterActionResult> => {
    assertValidIpcSender(event, getMainWindow());
    try {
      // Fixed trusted HTTPS destination; no renderer-provided URL is accepted.
      await shell.openExternal(RELEASES_URL);
      return { success: true };
    } catch {
      return { success: false, error: "Could not open the VEYRA Releases page in your browser." };
    }
  };

  main.handle(UPDATER_IPC_CHANNELS.CHECK_FOR_UPDATES, handleCheckForUpdates);
  main.handle(UPDATER_IPC_CHANNELS.DOWNLOAD_UPDATE, handleDownloadUpdate);
  main.handle(UPDATER_IPC_CHANNELS.INSTALL_UPDATE, handleInstallUpdate);
  main.handle(UPDATER_IPC_CHANNELS.GET_STATUS, handleGetStatus);
  main.handle(UPDATER_IPC_CHANNELS.SET_CHANNEL, handleSetChannel);
  main.handle(UPDATER_IPC_CHANNELS.SET_AUTO_CHECK, handleSetAutoCheck);
  main.handle(UPDATER_IPC_CHANNELS.OPEN_RELEASES, handleOpenReleases);

  updater.on("update-available", (info: UpdateInfo) => {
    if (info?.version && info.version !== currentVersion && state.state === "checking") {
      const keepDownloaded =
        canInstallDownloadedBaseline(activeCheckBaseline) &&
        activeCheckBaseline.latestVersion === info.version;
      state.latestVersion = info.version;
      state.state = keepDownloaded ? "downloaded" : "available";
      state.installReady = keepDownloaded;
      if (!keepDownloaded) state.progress = undefined;
      emitState();
    }
  });

  updater.on("update-not-available", () => {
    if (state.state === "checking") {
      if (canInstallDownloadedBaseline(activeCheckBaseline)) {
        state.state = "downloaded";
        state.installReady = true;
        state.latestVersion = activeCheckBaseline.latestVersion;
        state.releaseNotes = activeCheckBaseline.releaseNotes;
        state.progress = activeCheckBaseline.progress;
      } else {
        state.latestVersion = undefined;
        state.state = "idle";
        state.installReady = false;
      }
      emitState();
    }
  });

  updater.on("update-downloaded", (info: UpdateInfo) => {
    state.state = "downloaded";
    state.installReady = true;
    clearFailure();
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
      recordFailure(state.installReady ? "install" : state.latestVersion ? "download" : "check", error);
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
    main.removeHandler(UPDATER_IPC_CHANNELS.OPEN_RELEASES);
    updater.removeAllListeners();
  };
}
