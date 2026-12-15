// client/src/pages/Settings/AiSetupPage.tsx
//
// Hardware & local model management, reachable from Settings at `/ai-setup`.
// During first-time setup the same controls live in the onboarding AI step;
// after setup this page lets the user re-check hardware and add/remove models
// without restarting the wizard.

import { useCallback, useEffect, useState } from "react";
import { Cpu, RefreshCw } from "lucide-react";

import { PageContainer } from "@/components/layout/PageContainer";
import { LocalSetupPanel } from "@/components/onboarding/LocalSetupPanel";
import { ErrorState } from "@/components/common/ErrorState";
import { Button } from "@/components/ui/Button";
import { friendlyErrorMessage } from "@/lib/errors";
import {
  cancelHardwareInstall,
  installHardwareModel,
  loadHardwareAssessment,
  subscribeHardwareInstallProgress,
  uninstallHardwareModel,
  type HardwareLoadResult,
} from "@/services/ipc/hardwareClient";
import type {
  HardwareAssessmentResponse,
  ModelInstallProgress,
} from "../../../../shared/types/hardware";

type LoadState = HardwareLoadResult | { readonly state: "idle" | "loading" };

export function AiSetupPage({ onOpenAiSettings }: { readonly onOpenAiSettings?: () => void }) {
  const [load, setLoad] = useState<LoadState>({ state: "idle" });
  const [assessment, setAssessment] = useState<HardwareAssessmentResponse>();
  const [progress, setProgress] = useState<ModelInstallProgress>();
  const [installing, setInstalling] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (forceRefresh = false) => {
    setLoad({ state: "loading" });
    setError("");
    try {
      const result = await loadHardwareAssessment({ forceRefresh });
      setLoad(result);
      setAssessment(
        result.state === "ready" || result.state === "partial" ? result.assessment : undefined,
      );
    } catch (cause) {
      setLoad({
        state: "error",
        error: friendlyErrorMessage(cause, "Hardware assessment could not be loaded."),
      });
      setAssessment(undefined);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => subscribeHardwareInstallProgress(setProgress), []);

  const install = async (modelId: string) => {
    setInstalling(modelId);
    setProgress(undefined);
    setError("");
    setNotice("");
    try {
      const result = await installHardwareModel(modelId);
      if (!result?.installed) {
        throw new Error("The download finished but the model is not registered as installed.");
      }
      await refresh(true);
      setNotice("Model installed. It becomes available in local sessions.");
    } catch (cause) {
      setError(
        friendlyErrorMessage(cause, "Model installation failed. Check your connection and free disk space, then retry."),
      );
    } finally {
      setInstalling("");
      setProgress(undefined);
    }
  };

  const uninstall = async (modelId: string) => {
    setError("");
    setNotice("");
    try {
      await uninstallHardwareModel(modelId);
      await refresh(true);
      setNotice("Model removed from this device.");
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "Could not remove this model. Try again from Settings."));
    }
  };

  return (
    <PageContainer className="space-y-6 py-6 sm:py-7">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="veyra-eyebrow">AI setup</p>
          <h1 className="veyra-title mt-1 flex items-center gap-2 text-[27px]">
            <Cpu size={22} className="text-brand-strong" /> Hardware &amp; local models
          </h1>
          <p className="veyra-subtitle mt-2 max-w-3xl">
            Check what this computer can run, then install or remove local model packages. Nothing
            leaves this device and no benchmark runs automatically.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void refresh(true)} loading={load.state === "loading"}>
            <RefreshCw size={14} /> Re-check hardware
          </Button>
          {onOpenAiSettings && (
            <Button variant="secondary" size="sm" onClick={onOpenAiSettings}>
              Provider settings
            </Button>
          )}
        </div>
      </header>

      {error && (
        <ErrorState
          title="That action did not complete"
          message={error}
          onRetry={() => void refresh(true)}
          retryLabel="Re-check hardware"
          compact
        />
      )}
      {notice && (
        <p role="status" className="rounded-xl border border-success/20 bg-success-surface px-4 py-3 text-sm text-success">
          {notice}
        </p>
      )}

      <LocalSetupPanel
        load={load}
        error={load.state === "error" ? load.error : error}
        assessment={assessment}
        progress={progress}
        installing={installing}
        onRefresh={() => void refresh(true)}
        onInstall={(modelId) => void install(modelId)}
        onUninstall={(modelId) => void uninstall(modelId)}
        onCancel={() => void cancelHardwareInstall(installing)}
        onOpenSettings={onOpenAiSettings ?? (() => undefined)}
      />
    </PageContainer>
  );
}
