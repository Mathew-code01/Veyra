import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { friendlyErrorMessage } from "@/lib/errors";

const panel =
  "rounded-xl border border-[#E2E5EF] bg-white p-5 shadow-[0_12px_36px_-28px_rgba(24,32,68,0.34)]";

export function UpdatesSettings() {
  // Resolved from the running executable; never hard-code a build number here.
  const [currentVersion, setCurrentVersion] = useState("");
  const [channel, setChannel] = useState<"stable" | "beta">("stable");
  const [autoCheck, setAutoCheck] = useState(true);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [progressDetails, setProgressDetails] = useState("");
  const [status, setStatus] = useState<"up-to-date" | "available" | "downloading" | "downloaded" | "installing" | "error">("up-to-date");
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
  const [failureKind, setFailureKind] = useState<string>();
  const [failureStage, setFailureStage] = useState<string>();
  const [diagnosticId, setDiagnosticId] = useState<string>();
  const [installReady, setInstallReady] = useState(false);

  const clearFailureState = () => {
    setFailureKind(undefined);
    setFailureStage(undefined);
    setDiagnosticId(undefined);
  };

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
            if (result.latestVersion && result.latestVersion !== result.currentVersion) {
              setLatestVersion(result.latestVersion);
              if (result.state === "available") {
                setStatus("available");
              } else if (result.state === "downloaded") {
                setStatus("downloaded");
              } else if (result.state === "downloading") {
                setStatus("downloading");
                setDownloading(true);
                setDownloadProgress(result.progress?.percent ?? 0);
              } else if (result.state === "installing") {
                setStatus("installing");
              } else if (result.state === "error") {
                setStatus("error");
                setError(result.error ?? "Unknown error");
              } else {
                if (result.error) setError(result.error);
                if (result.state === "idle") setStatus("up-to-date");
              }
            } else if (result.state === "error") {
              setStatus("error");
              setError(result.error ?? "Unknown error");
            }
            setChannel(result.channel);
            setAutoCheck(result.autoCheck);
            setMinimumSupportedVersion(result.minimumSupportedVersion ?? "");
            setUpdateRequired(result.updateRequired === true);
            setUpdatesSupported(result.supported !== false);
            setUnsupportedReason(result.unsupportedReason ?? "");
            setInstallReady(result.installReady === true);
            setFailureKind(result.failureKind);
            setFailureStage(result.failureStage);
            setDiagnosticId(result.diagnosticId);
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
              setReleaseNotes("");
            } else if (!nextStatus.latestVersion) {
              setLatestVersion("");
            }
            setChannel(nextStatus.channel);
            setAutoCheck(nextStatus.autoCheck);
            setMinimumSupportedVersion(nextStatus.minimumSupportedVersion ?? "");
            setUpdateRequired(nextStatus.updateRequired === true);
            setUpdatesSupported(nextStatus.supported !== false);
            setUnsupportedReason(nextStatus.unsupportedReason ?? "");
            setInstallReady(nextStatus.installReady === true);
            setFailureKind(nextStatus.failureKind);
            setFailureStage(nextStatus.failureStage);
            setDiagnosticId(nextStatus.diagnosticId);
            if (nextStatus.lastChecked) {
              const date = new Date(nextStatus.lastChecked);
              setLastChecked(date.toLocaleString());
            }
            if (nextStatus.state === "checking") {
              setChecking(true);
            } else {
              setChecking(false);
            }
            if (nextStatus.state !== "error") {
              setError(nextStatus.error ?? "");
            }
            if (nextStatus.state === "available") {
              setDownloading(false);
              setStatus("available");
            } else if (nextStatus.state === "downloaded") {
              setDownloading(false);
              setStatus("downloaded");
              setDownloadProgress(100);
            } else if (nextStatus.state === "downloading") {
              setDownloading(true);
              setStatus("downloading");
            } else if (nextStatus.state === "installing") {
              setDownloading(false);
              setStatus("installing");
            } else if (nextStatus.state === "error") {
              setDownloading(false);
              setStatus("error");
              setError(nextStatus.error ?? "Unknown error");
            } else if (nextStatus.state === "idle") {
              setDownloading(false);
              setDownloadProgress(0);
              setReleaseNotes("");
              setInstallQueued(false);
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

  const checkForUpdates = async () => {
    if (!updatesSupported) {
      setStatus("error");
      setError(unsupportedReason || "This installation uses its platform package manager for updates.");
      return;
    }
    setChecking(true);
    clearFailureState();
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
            setInstallReady(result.data.downloaded === true);
            setDownloading(false);
            setStatus(result.data.downloaded ? "downloaded" : "available");
          } else {
            setStatus("up-to-date");
            setLatestVersion("");
            setUpdateRequired(false);
            setInstallReady(false);
          }
          clearFailureState();
          const date = new Date();
          setLastChecked(date.toLocaleString());
        } else {
          setStatus("error");
          setError(result.error ?? "Failed to check for updates");
          setFailureKind(result.failureKind);
          setFailureStage(result.failureStage);
          setDiagnosticId(result.diagnosticId);
        }
      } else {
        setStatus("error");
        setError("Updater not available");
      }
    } catch (err) {
      setStatus("error");
      setError(friendlyErrorMessage(err, "Failed to check for updates"));
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    clearFailureState();
    setError("");
    try {
      if (window.veyra?.updater?.downloadUpdate) {
        const result = await window.veyra.updater.downloadUpdate(latestVersion);
        if (!result.success) {
          setError(result.error ?? "Download failed");
          setFailureKind(result.failureKind);
          setFailureStage(result.failureStage);
          setDiagnosticId(result.diagnosticId);
          setInstallReady(false);
          setDownloading(false);
          setStatus("error");
        } else {
          setDownloading(false);
          setInstallReady(true);
          setStatus("downloaded");
        }
      }
    } catch (err) {
      setError(friendlyErrorMessage(err, "Download failed"));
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
            setFailureKind(result.failureKind);
            setFailureStage(result.failureStage);
            setDiagnosticId(result.diagnosticId);
            setStatus("error");
            return;
          }
          setInstallQueued(true);
        }
      } catch (err) {
        setError(friendlyErrorMessage(err, "Failed to queue update installation"));
        setStatus("error");
      }
      return;
    }

    clearFailureState();
    setStatus("installing");
    setDownloading(false);
    try {
      if (window.veyra?.updater?.installUpdate) {
        const result = await window.veyra.updater.installUpdate(true);
        if (!result.success) {
          setError(result.error ?? "Install failed");
          setFailureKind(result.failureKind);
          setFailureStage(result.failureStage);
          setDiagnosticId(result.diagnosticId);
          setStatus("error");
        }
      }
    } catch (err) {
      setError(friendlyErrorMessage(err, "Install failed"));
      setStatus("error");
    }
  };

  const retryFailedUpdateAction = async () => {
    if (failureStage === "download" && latestVersion) {
      await handleDownload();
      return;
    }
    if (failureStage === "install" && installReady) {
      await handleInstall(true);
      return;
    }
    await checkForUpdates();
  };

  const openReleasesPage = async () => {
    try {
      const result = await window.veyra?.updater?.openReleases?.();
      if (result && !result.success) {
        setError(result.error ?? "Could not open the VEYRA Releases page.");
      }
    } catch {
      setError("Could not open the VEYRA Releases page.");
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
        } else {
          setLatestVersion("");
          setReleaseNotes("");
          setDownloadProgress(0);
          setInstallQueued(false);
          setInstallReady(false);
          setError("");
          clearFailureState();
          setStatus("up-to-date");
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

  const currentIsPrerelease = /-beta\.\d+$/.test(currentVersion);
  const showErrorBanner = Boolean(error) && (status === "error" || status === "downloaded");
  const errorGuidance = (() => {
    const fallback = error || "The update could not be completed.";
    switch (failureKind) {
      case "no-compatible-release":
        return {
          title: "No compatible release for this device",
          detail: "We could not find a published release for your platform and channel yet. Try again later or download an installer from GitHub Releases.",
          retryLabel: "Check again",
        };
      case "network":
        return {
          title: "Can't reach the update service",
          detail: "Check your internet connection and try again. Your current VEYRA installation is unchanged.",
          retryLabel: "Try again",
        };
      case "integrity":
        return {
          title: "Update verification failed",
          detail: "The downloaded update did not pass integrity verification and was not installed. Retry the download or install manually from GitHub Releases.",
          retryLabel: failureStage === "install" ? "Retry install" : "Retry download",
        };
      case "signing":
        return {
          title: "This update requires a signed build",
          detail: "In-app updates on this platform require a signed and notarized package. Download the latest installer from GitHub Releases.",
          retryLabel: "Check again",
        };
      case "configuration":
        return {
          title: "Update service is not configured correctly",
          detail: fallback,
          retryLabel: "Try again",
        };
      case "download":
        return {
          title: "Update download failed",
          detail: "The update did not finish downloading. Your current version is unchanged. Retry the download or use GitHub Releases as a fallback.",
          retryLabel: "Retry download",
        };
      case "install":
        return {
          title: "Update installation failed",
          detail: "VEYRA could not start the installer. Your downloaded update is still ready to retry, or you can install the latest version from GitHub Releases.",
          retryLabel: "Retry install",
        };
      default:
        return failureStage === "download"
          ? {
              title: "Update download failed",
              detail: fallback,
              retryLabel: "Retry download",
            }
          : failureStage === "install"
            ? {
                title: "Update installation failed",
                detail: fallback,
                retryLabel: "Retry install",
              }
            : {
                title: "Couldn't check for updates",
                detail: fallback,
                retryLabel: "Try again",
              };
    }
  })();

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
                  v{currentVersion || "…"}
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
                {releaseNotes && (
                  <p className="mt-2 text-xs text-[#4E5A7E] leading-relaxed">
                    {releaseNotes}
                  </p>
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

        {/* Up to date / channel status banner */}
        {status === "up-to-date" && !checking && !downloading && !error && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-100 bg-emerald-50/60 p-3 text-xs text-emerald-900">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600" />
            <span>
              {channel === "stable" && currentIsPrerelease
                ? `You're running Early Access Beta v${currentVersion}. No newer Stable release is available yet; switch to the Beta channel to check for Beta updates.`
                : channel === "beta" && currentIsPrerelease
                  ? `You're on the latest Beta build (v${currentVersion}) available on the Beta channel.`
                  : channel === "beta"
                    ? `You're up to date on the Beta channel (v${currentVersion}).`
                    : `You are on the latest Stable version of VEYRA Desktop (v${currentVersion}).`}
            </span>
          </div>
        )}

        {/* Error state with recovery actions */}
        {showErrorBanner && (
          <div className="mt-4 rounded-lg border border-red-100 bg-red-50/70 p-4 text-xs text-red-950" role="alert">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 gap-2">
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-red-600" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold">{errorGuidance.title}</p>
                  <p className="leading-5 text-red-900">{errorGuidance.detail}</p>
                  {status === "downloaded" && installReady && (
                    <p className="leading-5 text-red-900">
                      Your downloaded update is still ready to install once a check succeeds.
                    </p>
                  )}
                  {diagnosticId && (
                    <p className="font-mono text-[10px] text-red-800/80">
                      Diagnostic reference: {diagnosticId} (no personal data; add it when requesting support)
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {updatesSupported && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void retryFailedUpdateAction()}
                    disabled={checking || downloading}
                  >
                    <RefreshCw size={12} />
                    <span>{errorGuidance.retryLabel}</span>
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => void openReleasesPage()}>
                  <ExternalLink size={12} />
                  <span>GitHub Releases</span>
                </Button>
              </div>
            </div>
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
              Check GitHub Releases for compatible updates while VEYRA is open.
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

      {/* Security and Integrity Architecture Note */}
      <div className="rounded-xl border border-indigo-100 bg-[#F8F7FF] p-4 text-xs text-[#182044]">
        <div className="flex items-center gap-2 font-semibold text-sm text-[#5638C4]">
          <ShieldCheck size={16} />
          <span>Release distribution &amp; integrity</span>
        </div>
        <p className="mt-1 leading-relaxed text-[#4E5A7E]">
          Releases are published through GitHub Releases over HTTPS. The updater validates the package
          metadata and digest supplied by the release, and does not install a package that fails
          verification. Current Early Access Beta builds are unsigned, so Windows may show an
          &ldquo;Unknown Publisher&rdquo; prompt. Stable releases require signed packages. Portable Windows
          builds use manual downloads and do not receive NSIS in-app updates.
        </p>
      </div>
    </div>
  );
}
