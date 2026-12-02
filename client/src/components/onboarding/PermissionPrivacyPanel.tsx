// client/src/components/onboarding/PermissionPrivacyPanel.tsx

import { Mic, Monitor, Bell, Camera, Accessibility, FolderOpen, Download, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { usePlatformPermissions } from "@/hooks/usePlatformPermissions";
import type { PermissionCategory, PermissionState } from "../../../../shared/types/permissions";

const CATEGORIES: ReadonlyArray<{
  id: PermissionCategory;
  label: string;
  icon: typeof Mic;
  explanation: string;
}> = [
  { id: "microphone", label: "Microphone", icon: Mic, explanation: "Asked only when you start a live session or voice practice." },
  { id: "screen-capture", label: "Screen context", icon: Monitor, explanation: "Asked only when you turn on screen-aware assistance." },
  { id: "notifications", label: "Notifications", icon: Bell, explanation: "Used for session reminders. You can decline and keep using the app." },
  { id: "camera", label: "Camera", icon: Camera, explanation: "Not required for interview practice." },
  { id: "accessibility", label: "Accessibility", icon: Accessibility, explanation: "Only used where the OS requires it for overlay behavior." },
  { id: "documents", label: "Documents", icon: FolderOpen, explanation: "Files are imported through the desktop file picker you control." },
  { id: "downloads", label: "Downloads", icon: Download, explanation: "Used only for model packages you explicitly choose to install." },
];

function describe(state: PermissionState | undefined, bridgeAvailable: boolean): string {
  if (!bridgeAvailable || state === "unknown") return "Not requested yet";
  if (state === "granted") return "Allowed";
  if (state === "denied") return "Blocked in system settings";
  return "Will prompt when needed";
}

export function PermissionPrivacyPanel() {
  const {
    permissions,
    busy,
    error,
    refreshAllPermissions,
    requestPermission,
  } = usePlatformPermissions();
  const bridgeAvailable = typeof window !== "undefined" && Boolean(window.veyra?.audio?.permissionStatus);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
            <ShieldCheck size={17} className="text-indigo-600" />
            Current permission state
          </div>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void refreshAllPermissions()}>
            Check current state
          </Button>
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-500">
          {bridgeAvailable
            ? "These values come from your operating system through VEYRA Desktop. Nothing is changed by checking."
            : "VEYRA Desktop is not available here, so live permission states cannot be read. No permission is requested in a browser."}
        </p>
        {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
      </div>

      <ul className="grid gap-2 sm:grid-cols-2">
        {CATEGORIES.map(({ id, label, icon: Icon, explanation }) => (
          <li key={id} className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Icon size={15} className="text-slate-500" />
                {label}
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                permissions[id] === "granted"
                  ? "bg-emerald-50 text-emerald-700"
                  : permissions[id] === "denied"
                    ? "bg-amber-50 text-amber-700"
                    : "bg-slate-100 text-slate-600"
              }`}>
                {describe(permissions[id], bridgeAvailable)}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-slate-500">{explanation}</p>
            {id === "microphone" && permissions.microphone !== "granted" && bridgeAvailable && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void requestPermission("microphone")}
                className="mt-2 text-[11px] font-medium text-indigo-700 underline disabled:opacity-50"
              >
                Allow microphone now (optional)
              </button>
            )}
          </li>
        ))}
      </ul>

      <div className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">
        Local processing keeps eligible work on this device. When you choose a cloud path, relevant content is sent to the provider you configured; their privacy terms then apply. Provider keys are stored with OS-backed encryption and are not sent to VEYRA Platform.
      </div>
    </div>
  );
}
