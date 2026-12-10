// client/src/components/onboarding/InstallationGuidance.tsx
//
// Distribution copy is tied to electron-builder.yml and the release workflow.
// No public download URL is rendered unless the updater reports one; the CI
// publish job is conditional on R2 credentials and is not assumed to be live.

import { useState } from "react";
import { ArrowUpCircle, Download, Info, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/Button";

type UpdateResult = Awaited<ReturnType<typeof window.veyra.updater.checkForUpdates>>;

interface InstallationGuidanceProps {
  readonly compact?: boolean;
}

export function InstallationGuidance({ compact = false }: InstallationGuidanceProps) {
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const check = async () => {
    setChecking(true);
    setMessage("");
    setError("");
    try {
      if (!window.veyra?.updater?.checkForUpdates) {
        setError("The updater is unavailable in this environment.");
        return;
      }
      const result: UpdateResult = await window.veyra.updater.checkForUpdates(true);
      if (!result.success || !result.data) {
        setError("The update service is not configured or could not be reached for this build. No download link is shown.");
        return;
      }
      setMessage(
        result.data.hasUpdate
          ? `Version ${result.data.latestVersion} is available. Use Settings → Updates to download and install it.`
          : "This installation is up to date according to the configured update service.",
      );
    } catch {
      setError("The update check failed. Check your connection and retry, or use Settings → Updates.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold text-slate-900">
          <Download size={16} className="text-indigo-600" />
          Desktop installers & updates
        </div>
        <Button size="sm" variant="outline" disabled={checking} onClick={() => void check()}>
          {checking ? <RefreshCw size={13} className="animate-spin" /> : <ArrowUpCircle size={13} />}
          Check for updates
        </Button>
      </div>

      {!compact && (
        <p className="mt-2">
          This build targets Windows (x64 NSIS installer and portable EXE), macOS (x64 and arm64 DMG/ZIP) and Linux (x64 AppImage, DEB, RPM, and tar.gz), as defined by the project's Electron Builder configuration.
        </p>
      )}
      <p className="mt-2 flex gap-1.5">
        <Info size={14} className="mt-0.5 shrink-0 text-slate-400" />
        <span>
          Public download links appear only after the release workflow publishes artifacts to configured storage. Until that publishing step is enabled, no download URL is shown here. If you are already in the app, you are installed — use the update check instead of re-downloading.
        </span>
      </p>
      {message && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-800">{error}</p>}
    </section>
  );
}
