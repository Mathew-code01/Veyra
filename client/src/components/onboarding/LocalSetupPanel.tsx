// client/src/components/onboarding/LocalSetupPanel.tsx

import { AlertCircle, CheckCircle2, Cpu, HardDrive, MemoryStick, RefreshCw, Sparkles, Trash2, Download } from "lucide-react";

import { Button } from "@/components/ui/Button";
import type { HardwareLoadResult } from "@/services/ipc/hardwareClient";
import type { HardwareAssessmentResponse, LocalModelAssessment, ModelInstallProgress } from "../../../../shared/types/hardware";

const order = ["highly_recommended", "supported_with_limitations", "not_recommended", "unsupported"] as const;
const labels: Record<(typeof order)[number], string> = {
  highly_recommended: "Strong fit",
  supported_with_limitations: "Supported with limits",
  not_recommended: "Not recommended for typical use",
  unsupported: "Not supported",
};
const bytes = (value: number) => value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(1)} GB` : `${Math.round(value / 1024 ** 2)} MB`;
const formatGB = (value: number | undefined) => Number.isFinite(value) ? `${value!.toFixed(1)} GB` : "Unavailable";

interface LocalSetupPanelProps {
  readonly load: HardwareLoadResult | { readonly state: "idle" | "loading" };
  readonly error: string;
  readonly assessment?: HardwareAssessmentResponse;
  readonly progress?: ModelInstallProgress;
  readonly installing: string;
  readonly onRefresh: () => void;
  readonly onInstall: (modelId: string) => void;
  readonly onUninstall: (modelId: string) => void;
  readonly onCancel: () => void;
  readonly onOpenSettings: () => void;
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500">{icon}{label}</div>
      <p className="mt-2 truncate text-xs font-medium text-slate-800" title={value}>{value}</p>
    </div>
  );
}

function ModelRow({
  model,
  installing,
  progress,
  onInstall,
  onUninstall,
  onCancel,
}: {
  model: LocalModelAssessment;
  installing: boolean;
  progress?: ModelInstallProgress;
  onInstall: () => void;
  onUninstall: () => void;
  onCancel: () => void;
}) {
  const busy = installing && Boolean(progress);
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">{model.name}</h3>
            <span className="rounded-full bg-indigo-50 px-2 py-1 text-[10px] font-medium text-indigo-700">{labels[model.classification]}</span>
            {model.ready && <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-medium text-emerald-700">Ready</span>}
          </div>
          <p className="mt-1 text-xs text-slate-500">{model.quantization} · {model.runtime} · {model.license.name}</p>
          <p className="mt-2 text-xs text-slate-600">
            RAM: {bytes(model.minimumRamBytes)} minimum, {bytes(model.recommendedRamBytes)} recommended · Download: {model.artifact ? bytes(model.artifact.sizeBytes) : "not available"}
          </p>
          {model.limitations.slice(0, 2).map((reason) => (
            <p key={reason} className="mt-1 text-xs text-amber-700">{reason}</p>
          ))}
        </div>
        <div className="shrink-0">
          {model.installed ? (
            <button type="button" onClick={onUninstall} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
              <Trash2 size={14} /> Remove
            </button>
          ) : model.artifact && model.canLoad ? (
            <Button size="sm" disabled={installing} onClick={onInstall}>
              <Download size={14} /> {installing ? "Installing…" : "Install"}
            </Button>
          ) : (
            <span className="text-[11px] text-slate-400">Not installable here</span>
          )}
        </div>
      </div>
      {installing && progress && (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded bg-slate-100" role="progressbar" aria-valuenow={Math.round(progress.percentage ?? 0)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress.percentage ?? 0}%` }} />
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>{progress.phase === "verifying" ? "Verifying checksum…" : `${progress.percentage ?? 0}% · ${bytes(progress.bytesDownloaded)} downloaded`}</span>
            <button type="button" onClick={onCancel} className="text-xs text-slate-500 underline disabled:opacity-50" disabled={!busy}>Cancel installation</button>
          </div>
        </div>
      )}
    </article>
  );
}

export function LocalSetupPanel({
  load,
  error,
  assessment,
  progress,
  installing,
  onRefresh,
  onInstall,
  onUninstall,
  onCancel,
  onOpenSettings,
}: LocalSetupPanelProps) {
  const loading = load.state === "idle" || load.state === "loading";
  const models = (assessment?.models ?? [])
    .filter((model) => model.modality === "llm")
    .slice()
    .sort((a, b) => order.indexOf(a.classification) - order.indexOf(b.classification));

  return (
    <div className="space-y-4">
      {loading && (
        <p role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
          Inspecting this computer… This stays on your device.
        </p>
      )}

      {load.state === "unsupported" && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-medium">Local assessment requires VEYRA Desktop</p>
          <p className="mt-1">The secure hardware bridge is not available in this environment. You can still finish setup with Cloud or BYOK, or open VEYRA Desktop to inspect this computer.</p>
        </div>
      )}

      {load.state === "error" && !assessment && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <div className="flex items-start gap-2">
            <AlertCircle size={17} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Hardware assessment failed</p>
              <p className="mt-1">{error || "Hardware information is temporarily unavailable. Try again."}</p>
              <Button className="mt-3" size="sm" variant="outline" onClick={onRefresh}>Retry assessment</Button>
            </div>
          </div>
        </div>
      )}

      {assessment && (
        <>
          {load.state === "partial" && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Some hardware details are unavailable. Recommendations use only the information detected.
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <Metric icon={<Cpu size={16} />} label="Processor" value={`${assessment.profile.cpu?.brand || "Unavailable"} · ${Number.isFinite(assessment.profile.cpu?.logicalCores) ? `${assessment.profile.cpu.logicalCores} threads` : "thread count unavailable"}`} />
            <Metric icon={<MemoryStick size={16} />} label="Memory" value={`${formatGB(assessment.profile.memory?.totalGB)} total · ${formatGB(assessment.profile.memory?.availableGB)} available`} />
            <Metric icon={<Sparkles size={16} />} label="Graphics" value={assessment.profile.gpus?.length ? assessment.profile.gpus.map((gpu) => `${gpu.model || "Graphics device"}${gpu.vramBytes ? ` · ${bytes(gpu.vramBytes)} VRAM` : ""}`).join(", ") : "No dedicated GPU detected"} />
            <Metric icon={<HardDrive size={16} />} label="Model storage volume" value={`${formatGB(assessment.profile.storage?.freeGB)} free`} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">Local runtime</p>
              <p className="mt-1 text-xs text-slate-500">
                {assessment.localRuntimeReady
                  ? `Registered runtimes: ${assessment.runtimeNames.join(", ")}`
                  : "No compatible local runtime is currently registered."}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={onRefresh} aria-label="Refresh hardware assessment">
              <RefreshCw size={15} /> Refresh
            </Button>
          </div>
          <p className="text-xs leading-5 text-slate-500">
            Runtime registration does not prove that a model is loaded or fast. No inference benchmark runs during setup. Installing a model is optional and can be skipped.
          </p>

          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {models.length ? models.map((model) => (
              <ModelRow
                key={model.modelId}
                model={model}
                installing={installing === model.modelId}
                progress={installing === model.modelId ? progress : undefined}
                onInstall={() => onInstall(model.modelId)}
                onUninstall={() => onUninstall(model.modelId)}
                onCancel={onCancel}
              />
            )) : (
              <p className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">No language model entries are available in the catalogue for this device.</p>
            )}
          </div>

          <p className="flex items-center gap-1.5 text-xs text-emerald-700">
            <CheckCircle2 size={14} /> No cloud request is made by this assessment.
          </p>
        </>
      )}

      <div className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">
        Cloud execution depends on configured providers and account policy. Review supported providers and securely configure your own key in Settings. Nothing here enables external processing.
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onOpenSettings}>Provider & key settings</Button>
      </div>
    </div>
  );
}
