// client/src/components/layout/Header.tsx

import { useEffect, useState } from "react";
import { ArrowRight, ArrowUpCircle, Download, Layers, RefreshCw, Settings2, ShieldCheck, WifiOff } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import brandMark from "@/assets/veyra-mark.svg";
import { cn } from "@/lib/cn";
import type { UpdaterStatus } from "../../../../shared/types/updater";
import type { BackendCompatibility } from "../../../../shared/types/compatibility";

import { getPageMeta } from "./navConfig";
import { NotificationCenterPopover } from "./NotificationCenterPopover";

type DesktopState = "checking" | "connected" | "local" | "offline";

export function Header() {
  const location = useLocation();
  const page = getPageMeta(location.pathname);
  const [desktop, setDesktop] = useState<DesktopState>("checking");
  const [overlayAvailable, setOverlayAvailable] = useState(false);
  const [overlayError, setOverlayError] = useState<string>();
  const [updateStatus, setUpdateStatus] = useState<UpdaterStatus>();
  const [compatibility, setCompatibility] = useState<BackendCompatibility>();

  useEffect(() => {
    setOverlayAvailable(Boolean(window.veyra?.overlay?.show));
    let active = true;
    void (async () => {
      try {
        if (!window.veyra?.platform?.getState) {
          if (active) setDesktop("offline");
          return;
        }
        const state = await window.veyra.platform.getState();
        if (active) setDesktop(state.authenticated ? "connected" : "local");
      } catch {
        if (active) setDesktop("offline");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const getCompatibility = async (force = false) => {
      try {
        const result = await window.veyra?.platform?.getCompatibility?.(force);
        if (active && result) setCompatibility(result);
      } catch {
        if (active) {
          setCompatibility({
            state: "unavailable",
            checkedAt: new Date().toISOString(),
            message: "VEYRA Platform could not be reached. Local features remain available.",
          });
        }
      }
    };
    void getCompatibility();
    const interval = window.setInterval(() => void getCompatibility(true), 5 * 60_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const updater = window.veyra?.updater;
    const unsubscribe = updater?.onStateChange?.((status) => {
      if (active) setUpdateStatus(status);
    });
    void updater?.getStatus?.().then((status) => {
      if (active) setUpdateStatus(status);
    }).catch(() => {
      if (active) setUpdateStatus(undefined);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const updateLabel = updateStatus?.state === "available"
    ? "Update available"
    : updateStatus?.state === "downloading"
      ? `Downloading update${updateStatus.progress ? ` ${updateStatus.progress.percent}%` : "…"}`
      : updateStatus?.state === "downloaded"
        ? "Restart to update"
        : updateStatus?.state === "installing"
          ? "Installing update…"
          : updateStatus?.state === "installed"
            ? `Updated to ${updateStatus.currentVersion}`
            : updateStatus?.state === "error"
              ? "Update check failed — retry"
              : undefined;

  const openOverlay = async () => {
    setOverlayError(undefined);
    try {
      if (!window.veyra?.overlay?.show) {
        throw new Error("The floating overlay is available in the desktop app only.");
      }
      const result = await window.veyra.overlay.show();
      if (!result.success) {
        throw new Error(result.error?.message ?? "The overlay could not be opened.");
      }
    } catch (cause) {
      setOverlayError(cause instanceof Error ? cause.message : "The overlay could not be opened.");
    }
  };

  const retryCompatibility = async () => {
    try {
      const result = await window.veyra?.platform?.getCompatibility?.(true);
      if (result) setCompatibility(result);
    } catch {
      setCompatibility({
        state: "unavailable",
        checkedAt: new Date().toISOString(),
        message: "VEYRA Platform could not be reached. Local features remain available.",
      });
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/85 px-4 backdrop-blur-xl sm:px-7">
      <div className="flex min-w-0 items-center gap-3">
        <Link to="/" className="flex items-center gap-2 lg:hidden" aria-label="VEYRA dashboard">
          <img src={brandMark} alt="" className="h-7 w-7" />
        </Link>
        <div className="hidden items-center gap-2 text-[11px] text-ink-faint sm:flex">
          <span className="font-semibold tracking-[0.14em] text-ink-faint">VEYRA</span>
          <span aria-hidden="true" className="text-line-strong">/</span>
        </div>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold text-ink">{page.label}</p>
          <p className="hidden truncate text-[11px] text-ink-faint sm:block">{page.description}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {compatibility?.state === "update-required" ? (
          <Link
            to="/settings?section=updates"
            className="inline-flex h-9 max-w-[190px] items-center gap-1.5 rounded-[10px] border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100 sm:px-3"
            title={compatibility.message}
            aria-label="Desktop update required. Open update settings."
          >
            <ArrowUpCircle size={13} className="shrink-0" />
            <span className="truncate">Desktop update required</span>
          </Link>
        ) : compatibility && compatibility.state !== "compatible" ? (
          <button
            type="button"
            onClick={() => void retryCompatibility()}
            className="inline-flex h-9 max-w-[190px] items-center gap-1.5 rounded-[10px] border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100 sm:px-3"
            title={`${compatibility.message} Click to retry.`}
            aria-label="Platform status unavailable. Retry compatibility check."
          >
            <RefreshCw size={13} className="shrink-0" />
            <span className="truncate">Platform status unavailable</span>
          </button>
        ) : null}

        {updateLabel && (
          <Link
            to="/settings?section=updates"
            className={cn(
              "inline-flex h-9 max-w-[190px] items-center gap-1.5 rounded-[10px] border px-2.5 text-[11px] font-semibold transition-colors sm:px-3",
              updateStatus?.state === "error"
                ? "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
                : "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100",
            )}
            title={`${updateLabel}. Open update settings for details.`}
            aria-label={`${updateLabel}. Open update settings`}
          >
            {updateStatus?.state === "downloading" ? (
              <Download size={13} className="shrink-0" />
            ) : updateStatus?.state === "installing" || updateStatus?.state === "installed" ? (
              <ArrowUpCircle size={13} className="shrink-0" />
            ) : updateStatus?.state === "error" ? (
              <RefreshCw size={13} className="shrink-0" />
            ) : (
              <ArrowUpCircle size={13} className="shrink-0" />
            )}
            <span className="truncate">{updateLabel}</span>
          </Link>
        )}

        <span
          className={cn(
            "hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium sm:inline-flex",
            desktop === "connected"
              ? "border-[#cfe9dc] bg-success-surface text-success"
              : desktop === "offline"
                ? "border-[#f2d3d3] bg-danger-surface text-danger"
                : "border-line bg-surface-soft text-ink-soft",
          )}
          title={
            desktop === "connected"
              ? "Signed in to VEYRA"
              : desktop === "local"
                ? "Local workspace — no cloud account required"
                : desktop === "offline"
                  ? "Desktop bridge unavailable"
                  : "Checking desktop status"
          }
        >
          {desktop === "offline" ? (
            <WifiOff size={11} />
          ) : (
            <ShieldCheck size={11} className={desktop === "connected" ? "" : "text-ink-faint"} />
          )}
          {desktop === "connected"
            ? "Account connected"
            : desktop === "local"
              ? "Local workspace"
              : desktop === "offline"
                ? "Desktop only"
                : "Checking…"}
        </span>

        {overlayAvailable && (
          <button
            type="button"
            onClick={() => void openOverlay()}
            className="hidden h-9 items-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink md:inline-flex"
            title="Open the floating copilot overlay"
          >
            <Layers size={14} /> Overlay
          </button>
        )}

        <NotificationCenterPopover />

        <Link
          to="/interview/setup"
          className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-ink px-3 text-xs font-semibold text-white transition-colors hover:bg-brand-strong sm:px-4 sm:text-[13px]"
        >
          <span className="hidden sm:inline">New practice</span>
          <span className="sm:hidden">Practice</span>
          <ArrowRight size={14} />
        </Link>

        <Link
          to="/settings"
          aria-label="Open settings"
          className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-line bg-surface text-ink-soft transition-colors hover:bg-muted hover:text-ink"
        >
          <Settings2 size={16} />
        </Link>
      </div>

      {overlayError && (
        <div
          role="alert"
          className="absolute right-4 top-[calc(100%+8px)] max-w-xs rounded-[10px] border border-[#f2d3d3] bg-danger-surface px-3 py-2 text-xs text-danger shadow-lg"
        >
          {overlayError}
          <button
            type="button"
            className="ml-2 font-semibold underline"
            onClick={() => setOverlayError(undefined)}
          >
            Dismiss
          </button>
        </div>
      )}
    </header>
  );
}
