// client/src/pages/Settings/PrivacySettings.tsx

import { useEffect } from "react";
import {
  Accessibility,
  Camera,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  HelpCircle,
  Mic,
  Monitor,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { usePlatformPermissions } from "@/hooks/usePlatformPermissions";
import type { PermissionCategory, PermissionState } from "../../../../shared/types/permissions";

const CATEGORY_COPY: Record<
  PermissionCategory,
  { label: string; icon: typeof Mic; detail: string; requestable: boolean }
> = {
  microphone: {
    label: "Microphone",
    icon: Mic,
    detail: "Used only after you press Start microphone in a live session or voice practice.",
    requestable: true,
  },
  "screen-capture": {
    label: "Screen context",
    icon: Monitor,
    detail: "Asked only when you turn on screen-aware assistance. Capture is always a separate, explicit step.",
    requestable: false,
  },
  notifications: {
    label: "Notifications",
    icon: HelpCircle,
    detail: "Used for session reminders. You can decline and keep using every other feature.",
    requestable: true,
  },
  camera: {
    label: "Camera",
    icon: Camera,
    detail: "Not required for interview practice and never started automatically.",
    requestable: false,
  },
  accessibility: {
    label: "Accessibility",
    icon: Accessibility,
    detail: "Only relevant on macOS for assistive integration. Not requested by default.",
    requestable: false,
  },
  documents: {
    label: "Documents folder",
    icon: FolderOpen,
    detail: "Accessed only for the file you explicitly choose to import.",
    requestable: false,
  },
  downloads: {
    label: "Downloads folder",
    icon: FolderOpen,
    detail: "Used only when you download a verified model package.",
    requestable: false,
  },
};

function stateTone(state: PermissionState): { label: string; className: string } {
  switch (state) {
    case "granted":
      return { label: "Granted", className: "border-[#cfe9dc] bg-success-surface text-success" };
    case "denied":
      return { label: "Denied", className: "border-[#f2d3d3] bg-danger-surface text-danger" };
    case "prompt":
      return { label: "Not requested", className: "border-[#f0dfb4] bg-warning-surface text-warning" };
    default:
      return { label: "Not checked", className: "border-line bg-surface-soft text-ink-soft" };
  }
}

export function PrivacySettings() {
  const {
    os,
    permissions,
    platformDetails,
    busy,
    error,
    refreshAllPermissions,
    requestPermission,
    openSystemSettings,
    getSettingsUrlForCategory,
    getSettingsLabelForCategory,
    isSupported,
  } = usePlatformPermissions();

  useEffect(() => {
    void refreshAllPermissions();
  }, [refreshAllPermissions]);

  const categories: PermissionCategory[] = [
    "microphone",
    "screen-capture",
    "notifications",
    "camera",
    "accessibility",
    "documents",
    "downloads",
  ];

  return (
    <div className="space-y-4">
      <Card className="border-brand-line bg-surface-tint shadow-none">
        <CardContent className="flex items-start gap-3 p-4 sm:p-5">
          <ShieldCheck className="mt-0.5 shrink-0 text-brand-strong" size={18} />
          <div>
            <p className="text-sm font-semibold text-ink">Capture is always initiated by you</p>
            <p className="mt-1 text-sm leading-6 text-ink-soft">
              VEYRA does not record in the background. Microphone and screen access begin only after an explicit
              action in the app, and the status is shown in the workspace while a session is running.
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Device permissions</h2>
          <p className="mt-0.5 text-xs text-ink-faint">
            {platformDetails
              ? `${platformDetails.os} ${platformDetails.osVersion} · screen capture ${platformDetails.screenCaptureSupported ? "supported" : "not supported"} · accessibility ${platformDetails.accessibilitySupported ? "supported" : "not supported"}`
              : "Checking reported platform capabilities…"}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void refreshAllPermissions()} loading={busy}>
          <RefreshCw size={14} /> Refresh status
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-[10px] border border-[#f2d3d3] bg-danger-surface px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-3">
        {categories.map((category) => {
          if (!isSupported(category)) return null;
          const copy = CATEGORY_COPY[category];
          const Icon = copy.icon;
          const state = permissions[category] ?? "unknown";
          const tone = stateTone(state);
          const settingsUrl = getSettingsUrlForCategory(category);
          return (
            <Card key={category}>
              <CardContent className="flex flex-wrap items-start gap-3 p-4 sm:flex-nowrap sm:items-center">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-surface-soft text-ink-soft">
                  <Icon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-ink">{copy.label}</p>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tone.className}`}>
                      {tone.label}
                    </span>
                    {state === "granted" && <CheckCircle2 size={13} className="text-success" />}
                  </div>
                  <p className="mt-1 max-w-2xl text-xs leading-5 text-ink-faint">{copy.detail}</p>
                </div>
                <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto">
                  {copy.requestable && state !== "granted" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void requestPermission(category)}
                    >
                      Request access
                    </Button>
                  )}
                  {settingsUrl && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openSystemSettings(category)}
                      title={getSettingsLabelForCategory(category)}
                    >
                      System settings <ExternalLink size={12} />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <p className="text-[11px] leading-5 text-ink-faint">
        States are reported by the operating system where the desktop bridge exposes them. A “Not checked”
        state means VEYRA has no reading yet, not that access has been granted. Some permissions can only be
        changed in {os === "darwin" ? "System Settings" : os === "win32" ? "Windows Settings" : "your desktop environment"}.
      </p>
    </div>
  );
}
