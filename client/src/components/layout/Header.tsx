// client/src/components/layout/Header.tsx

import { useEffect, useState } from "react";
import { ArrowRight, Layers, Settings2, ShieldCheck, WifiOff } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import brandMark from "@/assets/veyra-mark.svg";
import { cn } from "@/lib/cn";

import { getPageMeta } from "./navConfig";
import { friendlyErrorMessage } from "@/lib/errors";

type DesktopState = "checking" | "connected" | "local" | "offline";

export function Header() {
  const location = useLocation();
  const page = getPageMeta(location.pathname);
  const [desktop, setDesktop] = useState<DesktopState>("checking");
  const [overlayAvailable, setOverlayAvailable] = useState(false);
  const [overlayError, setOverlayError] = useState<string>();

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
      setOverlayError(friendlyErrorMessage(cause, "The floating overlay could not be opened. Try again."));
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
