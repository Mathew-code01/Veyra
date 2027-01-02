import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ReleaseNotes } from "@/components/updates/ReleaseNotes";
import type { DesktopNotificationSnapshot } from "../../../../shared/types/notifications";

const panel =
  "rounded-xl border border-[#E2E5EF] bg-white p-5 shadow-[0_12px_36px_-28px_rgba(24,32,68,0.34)]";

export function UpdatesSettings() {
  const [currentVersion, setCurrentVersion] = useState("0.5.7");
  const [channel, setChannel] = useState<"stable" | "beta">("stable");
  const [autoCheck, setAutoCheck] = useState(true);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [progressDetails, setProgressDetails] = useState("");
  const [status, setStatus] = useState<"up-to-date" | "available" | "downloading" | "downloaded" | "installing" | "installed" | "error">("up-to-date");
  const [installQueued, setInstallQueued] = useState(false);
  const [lastChecked, setLastChecked] = useState("Never");
  const [platformName, setPlatformName] = useState("Windows (x64)");
  const [latestVersion, setLatestVersion] = useState("");
  const [releaseNotes, setReleaseNotes] = useState("");
  const [minimumSupportedVersion, setMinimumSupportedVersion] = useState("");
  const [updateRequired, setUpdateRequired] = useState(false);
  const [error, setError] = useState("");
  const [updatesSupported, setUpdatesSupported] = useState(true);
  const [unsupportedReason, setUnsupportedReason] = useState("");
  const [notificationSnapshot, setNotificationSnapshot] = useState<DesktopNotificationSnapshot>();

  useEffect(() => {
    let active = true;
    let unsubscribeProgress: (() => void) | null = null;
    let unsubscribeState: (() => void) | null = null;

    const fetchAppInfo = async () => {
      try {
        if (window.veyra?.app?.getVersion) {
          const ver = await window.veyra.app.getVersion();
          if (active && ver) setCurrentVersion(ver);
        }
      } catch {
        // Fallback version
      }

      try {
        if (window.veyra?.app?.getPlatform) {
          const plat = await window.veyra.app.getPlatform();
          if (active) {
            if (plat === "win32") setPlatformName("Windows (x64)");
            else if (plat === "darwin") setPlatformName("macOS (Apple Silicon & Intel)");
            else if (plat === "linux") setPlatformName("Linux (x64 AppImage)");
          }
        }
      } catch {
        // Fallback platform
      }
    };

    const fetchUpdaterStatus = async () => {
      try {
        if (window.veyra?.updater?.getStatus) {
          const result = await window.veyra.updater.getStatus();
          if (active && result) {
            if (result.state === "installed") {
              setCurrentVersion(result.currentVersion);
              setLatestVersion(result.currentVersion);
              setStatus("installed");
            }
            if (result.latestVersion && result.latestVersion !== result.currentVersion) {
              setLatestVersion(result.latestVersion);
              setReleaseNotes(result.releaseNotes ?? "");
              if (result.state === "available") {
                setStatus("available");
              } else if (result.state === "downloaded") {
                setStatus("downloaded");
                setError(result.error ?? "");
              } else if (result.state === "downloading") {
                setStatus("downloading");
                setDownloading(true);
                setDownloadProgress(result.progress?.percent ?? 0);
              } else if (result.state === "installing") {
                setStatus("installing");
              } else if (result.state === "error") {
                setStatus("error");
                setError(result.error ?? "Unknown error");
              }
            } else if (result.state === "error") {
              setStatus("error");
              setError(result.error ?? "Unknown error");
            }
            setChannel(result.channel);
            setAutoCheck(result.autoCheck);
            setInstallQueued(result.installOnQuit === true);
            setMinimumSupportedVersion(result.minimumSupportedVersion ?? "");
            setUpdateRequired(result.updateRequired === true);
            setUpdatesSupported(result.supported !== false);
            setUnsupportedReason(result.unsupportedReason ?? "");
            if (result.lastChecked) {
              const date = new Date(result.lastChecked);
              setLastChecked(date.toLocaleString());
            }
          }
        }
      } catch {
        // Ignore status fetch errors
      }
    };

    const setupListeners = () => {
      if (window.veyra?.updater?.onProgress) {
        unsubscribeProgress = window.veyra.updater.onProgress((progress) => {
          if (active) {
            setDownloading(true);
            setDownloadProgress(progress.percent);
            if (progress.totalBytes > 0) {
              const downloadedMb = (progress.bytesDownloaded / (1024 * 1024)).toFixed(1);
              const totalMb = (progress.totalBytes / (1024 * 1024)).toFixed(1);
              setProgressDetails(`${downloadedMb} / ${totalMb} MB`);
            }
            setStatus("downloading");
          }
        });
      }
      if (window.veyra?.updater?.onStateChange) {
        unsubscribeState = window.veyra.updater.onStateChange((nextStatus) => {
          if (active) {
            if (nextStatus.latestVersion && nextStatus.latestVersion !== nextStatus.currentVersion) {
              setLatestVersion(nextStatus.latestVersion);
              if (nextStatus.releaseNotes !== undefined) {
                setReleaseNotes(nextStatus.releaseNotes);
              }
            } else if (!nextStatus.latestVersion) {
              setLatestVersion("");
              setReleaseNotes("");
            }
            setChannel(nextStatus.channel);
            setAutoCheck(nextStatus.autoCheck);
            setInstallQueued(nextStatus.installOnQuit === true);
            setMinimumSupportedVersion(nextStatus.minimumSupportedVersion ?? "");
            setUpdateRequired(nextStatus.updateRequired === true);
            setUpdatesSupported(nextStatus.supported !== false);
            setUnsupportedReason(nextStatus.unsupportedReason ?? "");
            if (nextStatus.lastChecked) {
              const date = new Date(nextStatus.lastChecked);
              setLastChecked(date.toLocaleString());
            }
            if (nextStatus.state === "checking") {
              setChecking(true);
            } else {
              setChecking(false);
            }
            if (nextStatus.state === "available") {
              setDownloading(false);
              setStatus("available");
            } else if (nextStatus.state === "downloaded") {
              setDownloading(false);
              setStatus("downloaded");
            } else if (nextStatus.state === "downloading") {
              setDownloading(true);
              setStatus("downloading");
            } else if (nextStatus.state === "installing") {
              setDownloading(false);
              setStatus("installing");
            } else if (nextStatus.state === "installed") {
              setDownloading(false);
              setInstallQueued(false);
              setCurrentVersion(nextStatus.currentVersion);
              setLatestVersion(nextStatus.currentVersion);
              setStatus("installed");
            } else if (nextStatus.state === "error") {
              setDownloading(false);
              setStatus("error");
              setError(nextStatus.error ?? "Unknown error");
            } else if (nextStatus.state === "idle") {
              setDownloading(false);
              if (!nextStatus.latestVersion || nextStatus.latestVersion === nextStatus.currentVersion) {
                setStatus("up-to-date");
              }
            }
          }
        });
      }
    };

    const initialize = async () => {
      await fetchAppInfo();
      await fetchUpdaterStatus();
      setupListeners();
    };

    void initialize();

    return () => {
      active = false;
      unsubscribeProgress?.();
      unsubscribeState?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    void window.veyra?.notifications?.getState().then((snapshot) => {
      if (active) setNotificationSnapshot(snapshot);
    }).catch(() => {
      if (active) setError("Notification preferences could not be loaded.");
    });
    return () => {
      active = false;
    };
  }, []);

  const checkForUpdates = async () => {
    if (!updatesSupported) {
      setStatus("error");
      setError(unsupportedReason || "This installation uses its platform package manager for updates.");
      return;
    }
    setChecking(true);
    setError("");
    setStatus("up-to-date");
    try {
      if (window.veyra?.updater?.checkForUpdates) {
        const result = await window.veyra.updater.checkForUpdates(true);
        if (result.success && result.data) {
          if (result.data.hasUpdate) {
            setLatestVersion(result.data.latestVersion);
            setReleaseNotes(result.data.releaseNotes ?? "");
            setMinimumSupportedVersion(result.data.minimumSupportedVersion ?? "");
            setUpdateRequired(result.data.updateRequired === true);
            setStatus(result.data.downloaded ? "downloaded" : "available");
          } else {
            setStatus("up-to-date");
            setLatestVersion("");
            setUpdateRequired(false);
          }
          const date = new Date();
          setLastChecked(date.toLocaleString());
        } else {
          setStatus("error");
          setError(result.error ?? "Failed to check for updates");
        }
      } else {
        setStatus("error");
        setError("Updater not available");
      }
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Failed to check for updates");
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    setError("");
    try {
      if (window.veyra?.updater?.downloadUpdate) {
        const result = await window.veyra.updater.downloadUpdate(latestVersion);
        if (!result.success) {
          setError(result.error ?? "Download failed");
          setDownloading(false);
          setStatus("error");
        } else {
          setDownloading(false);
          setStatus("downloaded");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
      setDownloading(false);
      setStatus("error");
    }
  };

  const handleInstall = async (restartNow = true) => {
    setError("");
    if (!restartNow) {
      try {
        if (window.veyra?.updater?.installUpdate) {
          const result = await window.veyra.updater.installUpdate(false);
          if (!result.success) {
            setError(result.error ?? "Failed to queue update installation");
            setStatus("error");
            return;
          }
          setInstallQueued(true);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to queue update installation");
        setStatus("error");
      }
      return;
    }

    setStatus("installing");
    setDownloading(false);
    try {
      if (window.veyra?.updater?.installUpdate) {
        const result = await window.veyra.updater.installUpdate(true);
        if (!result.success) {
          setError(result.error ?? "Install failed");
          setStatus("error");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Install failed");
      setStatus("error");
    }
  };

  const handleChannelChange = async (newChannel: "stable" | "beta") => {
    setChannel(newChannel);
    try {
      if (window.veyra?.updater?.setChannel) {
        const result = await window.veyra.updater.setChannel(newChannel);
        if (!result.success) {
          setChannel(channel);
          setError(result.error ?? "Failed to change update channel");
        }
      }
    } catch (err) {
      setChannel(channel);
      setError(err instanceof Error ? err.message : "Failed to change update channel");
    }
  };

  const handleAutoCheckChange = async (enabled: boolean) => {
    setAutoCheck(enabled);
    try {
      if (window.veyra?.updater?.setAutoCheck) {
        const result = await window.veyra.updater.setAutoCheck(enabled);
        if (!result.success) {
          setAutoCheck(autoCheck);
          setError(result.error ?? "Failed to update automatic check setting");
        }
      }
    } catch (err) {
      setAutoCheck(autoCheck);
      setError(err instanceof Error ? err.message : "Failed to update automatic check setting");
    }
  };

  const handleNotificationPreferenceChange = async (
    key: "desktopEnabled" | "updateNotifications",
    enabled: boolean,
  ) => {
    if (!notificationSnapshot || !window.veyra?.notifications) return;
    const previous = notificationSnapshot;
    const preferences = { ...previous.preferences, [key]: enabled };
    setNotificationSnapshot({ ...previous, preferences });
    try {
      const result = await window.veyra.notifications.setPreferences(preferences);
      if (!result.success || !result.data) {
        setNotificationSnapshot(previous);
        setError(result.error ?? "Notification preferences could not be saved.");
        return;
      }
      setNotificationSnapshot(result.data);
      setError("");
    } catch (cause) {
      setNotificationSnapshot(previous);
      setError(cause instanceof Error ? cause.message : "Notification preferences could not be saved.");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold text-[#182044]">Updates & Releases</h2>
        <p className="mt-1 text-xs text-[#4E5A7E]">
          Manage desktop application updates, release channels, and installation integrity.
        </p>
      </div>

      {/* Current Version & Update Status */}
      <div className={panel}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#ECE9FB] text-[#6b4fe0] border border-indigo-100">
              <ArrowUpCircle size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-sm text-[#182044]">
                  VEYRA Desktop
                </h3>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700">
                  v{currentVersion}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                    channel === "beta"
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                  }`}
                >
                  {channel === "beta" ? "Beta Channel" : "Stable Channel"}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#4E5A7E]">
                Target platform: <strong className="font-medium text-[#182044]">{platformName}</strong>
              </p>
              {!updatesSupported && unsupportedReason && <p className="mt-2 max-w-md text-xs leading-5 text-amber-800">{unsupportedReason}</p>}
              <div className="mt-2 flex items-center gap-2 text-[11px] text-[#8891A9]">
                <Clock size={12} />
                <span>Last checked: {lastChecked}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              disabled={checking || downloading || !updatesSupported}
              onClick={() => void checkForUpdates()}
            >
              <RefreshCw size={13} className={checking ? "animate-spin" : ""} />
              <span>{checking ? "Checking…" : "Check for updates"}</span>
            </Button>
          </div>
        </div>

        {updateRequired && (
          <div className="mt-4 flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950" role="alert">
            <AlertCircle size={18} className="mt-0.5 shrink-0" />
            <p>
              VEYRA {currentVersion} is below the minimum supported version {minimumSupportedVersion}.
              Start no new interview until the required update is installed. Active sessions are not interrupted;
              use the update action above to download it.
            </p>
          </div>
        )}

        {status === "installed" && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50/60 p-3 text-xs text-emerald-900" role="status">
            <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />
            <span>VEYRA restarted on version {currentVersion}; the update is installed.</span>
          </div>
        )}

        {/* Update Available */}
        {(status === "available" || status === "downloaded") && latestVersion && (
          <div className="mt-4 rounded-lg border border-indigo-100 bg-[#F8F7FF] p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <Sparkles size={16} className="shrink-0 text-indigo-600" />
                  <h4 className="font-semibold text-sm text-[#182044]">
                    Update available: v{latestVersion}
                  </h4>
                </div>
                <div className="mt-2"><ReleaseNotes markdown={releaseNotes} /></div>
                {status === "downloaded" && error && (
                  <p className="mt-2 text-xs text-amber-800" role="status">{error}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {status === "downloaded" && (
                  <Button size="sm" variant="outline" onClick={() => void handleInstall(false)}>
                    <span>{installQueued ? "Queued for quit" : "Install later"}</span>
                  </Button>
                )}
                <Button size="sm" onClick={() => void (status === "downloaded" ? handleInstall(true) : handleDownload())} disabled={downloading}>
                  {status === "downloaded" ? <ArrowUpCircle size={13} /> : <Download size={13} />}
                  <span>{downloading ? "Downloading…" : status === "downloaded" ? "Restart to install" : "Download update"}</span>
                </Button>
              </div>
            </div>
            {downloading && (
              <div className="mt-3">
                <div className="flex items-center justify-between text-[11px] text-[#4E5A7E] mb-1">
                  <span>Downloading…</span>
                  <span>{downloadProgress}%</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 transition-all duration-300"
                    style={{ width: `${downloadProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Downloading */}
        {status === "downloading" && (
          <div className="mt-4 rounded-lg border border-indigo-100 bg-[#F8F7FF] p-4">
            <div className="flex items-center justify-between text-sm text-indigo-700">
              <div className="flex items-center gap-2">
                <Download size={16} className="animate-spin" />
                <span>Downloading update… {downloadProgress}%</span>
              </div>
              {progressDetails && <span className="text-xs text-[#4E5A7E]">{progressDetails}</span>}
            </div>
            <div className="mt-2 h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-indigo-500 transition-all duration-300"
                style={{ width: `${downloadProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Installing */}
        {status === "installing" && (
          <div className="mt-4 rounded-lg border border-amber-100 bg-amber-50 p-4">
            <div className="flex items-center gap-2 text-sm text-amber-700">
              <ArrowUpCircle size={16} className="animate-spin" />
              <span>Installing update and restarting…</span>
            </div>
            <p className="mt-1 text-xs text-amber-600">
              The application will restart automatically to complete the installation.
            </p>
          </div>
        )}

        {/* Up to date confirmation banner */}
        {status === "up-to-date" && !checking && !downloading && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50/60 p-3 text-xs text-emerald-900">
            <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />
            <span>You are on the latest version of VEYRA Desktop.</span>
          </div>
        )}

        {/* Error state */}
        {status === "error" && error && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-100 bg-red-50/60 p-3 text-xs text-red-900">
            <div className="flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
            {updatesSupported && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void (latestVersion ? handleDownload() : checkForUpdates())}
                disabled={checking || downloading}
              >
                <RefreshCw size={12} />
                <span>Retry</span>
              </Button>
            )}
          </div>
        )}

        {/* Channel Selection */}
        <div className="mt-6 border-t border-[#E2E5EF] pt-4">
          <p className="text-xs font-semibold text-[#182044]">Release channel</p>
          <p className="mt-0.5 text-[11px] text-[#8891A9]">
            Stable receives fully validated releases. Beta receives early access builds.
          </p>
          <div className="mt-3 grid max-w-sm grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleChannelChange("stable")}
              className={`flex h-9 items-center justify-center rounded-lg border text-xs font-semibold transition ${
                channel === "stable"
                  ? "border-[#6b4fe0] bg-[#ECE9FB] text-[#5638C4]"
                  : "border-[#E2E5EF] bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              Stable (Recommended)
            </button>
            <button
              type="button"
              onClick={() => void handleChannelChange("beta")}
              className={`flex h-9 items-center justify-center rounded-lg border text-xs font-semibold transition ${
                channel === "beta"
                  ? "border-[#6b4fe0] bg-[#ECE9FB] text-[#5638C4]"
                  : "border-[#E2E5EF] bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              Beta (Early preview)
            </button>
          </div>
        </div>

        {/* Auto check toggle */}
        <div className="mt-4 flex items-center justify-between border-t border-[#E2E5EF] pt-4">
          <div>
            <p className="text-xs font-semibold text-[#182044]">
              Check for updates automatically
            </p>
            <p className="text-[11px] text-[#8891A9]">
              Receive in-app alerts when a new signed release is verified.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoCheck}
            onClick={() => void handleAutoCheckChange(!autoCheck)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
              autoCheck ? "bg-[#6b4fe0]" : "bg-slate-200"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                autoCheck ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </div>

      <section className={panel} aria-labelledby="notification-preferences-heading">
        <h3 id="notification-preferences-heading" className="text-sm font-semibold text-[#182044]">
          Notifications
        </h3>
        <p className="mt-1 text-xs leading-5 text-[#4E5A7E]">
          Important activity remains in VEYRA’s notification centre. Windows controls whether desktop alerts can appear.
        </p>
        {notificationSnapshot && (
          <>
            <div className="mt-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#182044]">Desktop notifications</p>
                <p className="text-[11px] text-[#8891A9]">Show alerts while VEYRA is running in the background.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Desktop notifications"
                aria-checked={notificationSnapshot.preferences.desktopEnabled}
                onClick={() => void handleNotificationPreferenceChange("desktopEnabled", !notificationSnapshot.preferences.desktopEnabled)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  notificationSnapshot.preferences.desktopEnabled ? "bg-[#6b4fe0]" : "bg-slate-200"
                }`}
              >
                <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                  notificationSnapshot.preferences.desktopEnabled ? "translate-x-4" : "translate-x-0"
                }`} />
              </button>
            </div>
            <div className="mt-4 flex items-center justify-between gap-4 border-t border-[#E2E5EF] pt-4">
              <div>
                <p className="text-xs font-semibold text-[#182044]">Update alerts</p>
                <p className="text-[11px] text-[#8891A9]">Notify me when an update has finished downloading.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Update alerts"
                aria-checked={notificationSnapshot.preferences.updateNotifications}
                onClick={() => void handleNotificationPreferenceChange("updateNotifications", !notificationSnapshot.preferences.updateNotifications)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  notificationSnapshot.preferences.updateNotifications ? "bg-[#6b4fe0]" : "bg-slate-200"
                }`}
              >
                <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                  notificationSnapshot.preferences.updateNotifications ? "translate-x-4" : "translate-x-0"
                }`} />
              </button>
            </div>
            <p className="mt-3 text-[11px] text-[#8891A9]">
              {notificationSnapshot.desktopSupported
                ? "If Windows suppresses alerts, enable VEYRA under Windows Settings > System > Notifications."
                : "This system does not support native desktop notifications. In-app notification history remains available."}
            </p>
          </>
        )}
      </section>

      {/* Security and Integrity Architecture Note */}
      <div className="rounded-xl border border-indigo-100 bg-[#F8F7FF] p-4 text-xs text-[#182044]">
        <div className="flex items-center gap-2 font-semibold text-sm text-[#5638C4]">
          <ShieldCheck size={16} />
          <span>Signed release distribution & integrity</span>
        </div>
        <p className="mt-1 leading-relaxed text-[#4E5A7E]">
          Stable updates are published through GitHub Releases over HTTPS. The updater validates
          the package metadata and digest supplied by the release. macOS packages remain unsigned
          until VEYRA has Apple Developer signing and notarization credentials. Portable Windows
          builds use manual downloads and do not receive NSIS in-app updates.
        </p>
      </div>
    </div>
  );
}
