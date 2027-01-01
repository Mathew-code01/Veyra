import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  CircleAlert,
  Cloud,
  KeyRound,
  Laptop,
  ShieldCheck,
  Sparkles,
  UserRound,
  WandSparkles,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { InstallationGuidance } from "@/components/onboarding/InstallationGuidance";
import { LocalSetupPanel } from "@/components/onboarding/LocalSetupPanel";
import { ModeSelector } from "@/components/onboarding/ModeSelector";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { PermissionPrivacyPanel } from "@/components/onboarding/PermissionPrivacyPanel";
import type { HardwareAssessmentResponse, ModelInstallProgress } from "../../../../shared/types/hardware";
import type { BrowserSignInStatus } from "../../../../shared/types/platform";
import {
  cancelHardwareInstall,
  installHardwareModel,
  loadHardwareAssessment,
  subscribeHardwareInstallProgress,
  uninstallHardwareModel,
  type HardwareLoadResult,
} from "@/services/ipc/hardwareClient";
import {
  ONBOARDING_STEPS,
  advanceOnboarding,
  canFinish,
  clampStep,
  errorMessage,
  isSetupComplete,
  needsLocalSetup,
  normalizeModes,
  persistOnboardingPreferences,
  readModesPreference,
  requiresAccount,
  retreatOnboarding,
  suggestedExecutionMode,
  type OnboardingMode,
} from "./onboardingFlow";

const STEP_ICONS = [Sparkles, UserRound, WandSparkles, ShieldCheck, CheckCircle2] as const;

type LoadState = HardwareLoadResult | { readonly state: "idle" | "loading" };
const ONBOARDING_PROGRESS_KEY = "veyra:onboarding-step";
const ONBOARDING_DRAFT_MODES_KEY = "veyra:onboarding-draft-modes";

export function Onboarding({ initialStep = 0 }: { initialStep?: number }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(() => {
    if (initialStep !== 0) return clampStep(initialStep);
    try {
      const saved = Number(window.localStorage.getItem(ONBOARDING_PROGRESS_KEY));
      if (Number.isInteger(saved) && saved > 0) return clampStep(saved);
    } catch {
      // Setup remains usable when browser storage is unavailable.
    }
    return clampStep(initialStep);
  });
  const [modes, setModes] = useState<OnboardingMode[]>(() => {
    try {
      const draft = window.localStorage.getItem(ONBOARDING_DRAFT_MODES_KEY);
      if (draft) {
        const parsed: unknown = JSON.parse(draft);
        return normalizeModes(parsed);
      }
    } catch {
      // Fall back to the last completed setup preference.
    }
    return readModesPreference();
  });
  const [authenticated, setAuthenticated] = useState(false);
  const [accountEmail, setAccountEmail] = useState("");
  const [browserSignInStatus, setBrowserSignInStatus] = useState<BrowserSignInStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [warning, setWarning] = useState("");
  const [load, setLoad] = useState<LoadState>({ state: "idle" });
  const [assessment, setAssessment] = useState<HardwareAssessmentResponse>();
  const [progress, setProgress] = useState<ModelInstallProgress>();
  const [installing, setInstalling] = useState("");

  // A local-only/BYOK user is not authenticated, so EntryGate would otherwise
  // send them back here on every launch. Completing setup is the single signal
  // the entry gate already listens for; re-using it avoids touching the router.
  useEffect(() => {
    if (initialStep !== 0 || !isSetupComplete()) return;
    window.dispatchEvent(new Event("veyra:setup-complete"));
  }, [initialStep]);

  useEffect(() => {
    let active = true;
    const platform = window.veyra?.platform;
    const applyStatus = (status: BrowserSignInStatus | undefined) => {
      if (!active || !status) return;
      setBrowserSignInStatus(status);
      if (status.phase === "completed") {
        void platform?.getState?.().then((state) => {
          if (!active || !state.authenticated) return;
          setAuthenticated(true);
          setAccountEmail(state.user?.email ?? "");
          setNotice("Your VEYRA account is ready.");
        }).catch(() => undefined);
      }
    };
    const unsubscribe = platform?.onBrowserSignInStatus?.((status) => applyStatus(status));
    void platform?.getBrowserSignInStatus?.().then((status) => applyStatus(status)).catch(() => undefined);
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const check = async () => {
      if (!window.veyra?.platform?.getState) return;
      try {
        const state = await window.veyra.platform.getState();
        if (!active) return;
        setAuthenticated(state.authenticated);
        setAccountEmail(state.user?.email ?? "");
      } catch {
        // Platform outage must not block local or BYOK setup.
      }
    };
    void check();
    return () => { active = false; };
  }, []);

  useEffect(() => subscribeHardwareInstallProgress(setProgress), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(ONBOARDING_PROGRESS_KEY, String(step));
    } catch {
      // Progress persistence is best-effort; it must not block setup.
    }
  }, [step]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ONBOARDING_DRAFT_MODES_KEY, JSON.stringify(modes));
    } catch {
      // Draft preferences are best-effort and do not block setup.
    }
  }, [modes]);

  const loadAssessment = useCallback(async (forceRefresh = false) => {
    setLoad({ state: "loading" });
    setError("");
    try {
      const result = await loadHardwareAssessment({ forceRefresh });
      setLoad(result);
      setAssessment(result.state === "ready" || result.state === "partial" ? result.assessment : undefined);
    } catch (cause) {
      setLoad({ state: "error", error: errorMessage(cause, "Hardware assessment could not be loaded.") });
      setAssessment(undefined);
    }
  }, []);

  useEffect(() => {
    if (ONBOARDING_STEPS[step].id === "ai" && load.state === "idle") void loadAssessment();
  }, [step, load.state, loadAssessment]);

  const signIn = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!window.veyra?.platform?.browserSignIn) {
        throw new Error("Desktop sign-in is unavailable in this environment.");
      }
      const result = await window.veyra.platform.browserSignIn();
      setAuthenticated(result.authenticated);
      setAccountEmail(result.user?.email ?? "");
      setNotice("Signed in with your VEYRA account. Cloud usage remains governed by account policy.");
    } catch (cause) {
      setError(errorMessage(cause, "Sign-in did not complete. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const cancelSignIn = () => {
    setNotice("Canceling secure sign-in...");
    void window.veyra?.platform?.cancelBrowserSignIn?.().then((result) => {
      if (!result.cancelled) {
        setNotice("");
        setError("No sign-in attempt is currently running.");
      }
    }).catch((cause) => {
      setError(errorMessage(cause, "Sign-in could not be canceled. You can keep waiting or try again."));
    });
  };

  const install = async (modelId: string) => {
    setInstalling(modelId);
    setProgress(undefined);
    setError("");
    try {
      const result = await installHardwareModel(modelId);
      if (!result?.installed) throw new Error("The download finished but the model is not registered as installed.");
      await loadAssessment(true);
      setNotice("Model installed. No inference speed is promised until you use it.");
    } catch (cause) {
      setError(errorMessage(cause, "Model installation failed. You can retry here or in Settings."));
    } finally {
      setInstalling("");
      setProgress(undefined);
    }
  };

  const uninstall = async (modelId: string) => {
    setError("");
    try {
      await uninstallHardwareModel(modelId);
      await loadAssessment(true);
    } catch (cause) {
      setError(errorMessage(cause, "Could not remove this model."));
    }
  };

  const goNext = () => {
    setError("");
    setNotice("");
    const result = advanceOnboarding({ step, modes, authenticated });
    if (!result.ok) {
      setError(result.message ?? "Complete this step before continuing.");
      return;
    }
    setStep(result.nextStep);
  };

  const goBack = () => {
    setError("");
    setNotice("");
    setStep(retreatOnboarding(step));
  };

  const finish = async (force = false) => {
    const ready = canFinish({ step, modes, authenticated });
    if (!ready.ok) {
      setError(ready.message ?? "Finish setup is not available yet.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    let warningMessage = "";
    const executionMode = suggestedExecutionMode(modes);
    if (!force && executionMode) {
      try {
        if (!window.veyra?.providers?.setExecutionMode) {
          warningMessage = "This environment could not confirm the desktop execution-mode setting. Local-only remains the desktop default.";
        } else {
          const result = await window.veyra.providers.setExecutionMode({ mode: executionMode });
          if (!result?.success) warningMessage = "The desktop execution-mode preference could not be saved. You can set local-only in Settings.";
        }
      } catch (cause) {
        warningMessage = errorMessage(cause, "The desktop execution-mode preference could not be saved. You can set local-only in Settings.");
      }
    }
    setBusy(false);
    if (warningMessage && !force) {
      setWarning(warningMessage);
      return;
    }
    setWarning("");
    persistOnboardingPreferences(modes);
    try {
      window.localStorage.removeItem(ONBOARDING_PROGRESS_KEY);
      window.localStorage.removeItem(ONBOARDING_DRAFT_MODES_KEY);
    } catch {
      // Completing setup does not depend on browser storage availability.
    }
    window.dispatchEvent(new Event("veyra:setup-complete"));
    navigate("/", { replace: true });
  };

  const stepId = ONBOARDING_STEPS[step].id;
  const Icon = STEP_ICONS[step];
  const continueLabel =
    stepId === "account" && !authenticated
      ? "Continue without an account"
      : stepId === "ai"
        ? "Continue (models optional)"
        : stepId === "finish"
          ? "Finish setup"
          : "Continue";
  const browserAuthPending = ["preparing", "opening-browser", "browser-slow", "waiting", "connecting"]
    .includes(browserSignInStatus?.phase ?? "");
  const signInButtonLabel = browserSignInStatus?.phase === "connecting"
    ? "Connecting to VEYRA..."
    : browserSignInStatus?.phase === "waiting" || browserSignInStatus?.phase === "browser-slow"
      ? "Waiting for browser sign-in..."
      : "Opening secure sign-in...";

  return (
    <OnboardingShell
      step={step}
      icon={<Icon size={22} />}
      error={error}
      notice={notice}
      busy={busy}
      onBack={step > 0 ? goBack : undefined}
      onContinue={stepId === "finish" ? () => void finish() : goNext}
      continueLabel={continueLabel}
      footer={
        warning && stepId === "finish" ? (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <CircleAlert size={16} className="shrink-0" />
            <span className="flex-1">{warning}</span>
            <Button size="sm" variant="outline" onClick={() => void finish(true)}>Finish anyway</Button>
          </div>
        ) : undefined
      }
    >
      {stepId === "welcome" && (
        <div className="space-y-3">
          <ModeSelector selected={modes} onChange={setModes} disabled={busy} />
          {needsLocalSetup(modes) && !requiresAccount(modes) && (
            <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <Laptop size={15} /> Local-only is selected — no account or cloud sign-in is required.
            </p>
          )}
        </div>
      )}

      {stepId === "account" && (
        <div className="mt-6 space-y-3">
          {authenticated ? (
            <Card className="p-4">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-50 text-indigo-700"><UserRound size={18} /></span>
                <div>
                  <p className="text-sm font-medium text-slate-900">Signed in as {accountEmail || "your VEYRA account"}</p>
                  <p className="mt-1 text-xs text-slate-500">Cloud execution remains off until account policy and explicit consent allow it.</p>
                </div>
              </div>
            </Card>
          ) : (
            <>
              <Button className="w-full" disabled={busy || browserAuthPending} onClick={() => void signIn()}>
                <Cloud size={16} /> {busy || browserAuthPending ? signInButtonLabel : "Sign in or create an account"}
              </Button>
              {browserAuthPending && (
                <p role="status" className="text-center text-xs leading-5 text-indigo-700">
                  {browserSignInStatus?.message ?? "Preparing secure sign-in..."}
                </p>
              )}
              <p className="text-center text-xs leading-5 text-slate-500">
                Authentication opens in your system browser and uses your VEYRA Website account. Sessions are stored with OS-backed secure storage.
              </p>
              {(busy || browserAuthPending) && (
                <button type="button" className="w-full text-sm text-slate-500 hover:text-slate-900" onClick={cancelSignIn}>
                  Cancel sign-in
                </button>
              )}
            </>
          )}
          {requiresAccount(modes) && !authenticated && (
            <p role="status" className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <CircleAlert size={15} className="mt-0.5 shrink-0" />
              VEYRA Cloud is selected. Sign in, or go back and choose BYOK or Local to continue without an account.
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={() => navigate("/account")}>Account settings</Button>
            <Button size="sm" variant="ghost" onClick={() => navigate("/settings")}>Provider & key settings</Button>
          </div>
        </div>
      )}

      {stepId === "ai" && (
        <div className="mt-6">
          {needsLocalSetup(modes) ? (
            <LocalSetupPanel
              load={load}
              error={load.state === "error" ? load.error : error}
              assessment={assessment}
              progress={progress}
              installing={installing}
              onRefresh={() => void loadAssessment(true)}
              onInstall={(modelId) => void install(modelId)}
              onUninstall={(modelId) => void uninstall(modelId)}
              onCancel={() => void cancelHardwareInstall(installing)}
              onOpenSettings={() => navigate("/settings")}
            />
          ) : (
            <div className="space-y-3">
              <Card className="p-4 text-sm leading-6 text-slate-600">
                Local models are not part of your current selection. You can continue now and enable them later in Settings; no hardware scan or model download is required for Cloud or BYOK.
              </Card>
              {installing && (
                <button type="button" className="text-xs text-slate-500 underline" onClick={() => void cancelHardwareInstall(installing)}>
                  Cancel model installation
                </button>
              )}
              {installing && progress?.phase === "verifying" && (
                <p className="sr-only" aria-live="polite">Verifying downloaded model integrity.</p>
              )}
            </div>
          )}
        </div>
      )}

      {stepId === "privacy" && (
        <div className="mt-6">
          <PermissionPrivacyPanel />
        </div>
      )}

      {stepId === "finish" && (
        <div className="mt-6 space-y-4">
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-slate-900">What you chose</h2>
            <ul className="mt-3 space-y-2 text-xs leading-5 text-slate-600">
              <li className="flex gap-2">
                {modes.includes("cloud") ? <Cloud size={15} className="mt-0.5 shrink-0 text-indigo-600" /> : <CircleAlert size={15} className="mt-0.5 shrink-0 text-slate-400" />}
                <span><strong className="font-medium text-slate-800">VEYRA Cloud:</strong> {modes.includes("cloud") ? (authenticated ? "account connected; execution still requires policy and consent." : "selected but not signed in — finish is blocked until you sign in or change modes.") : "not selected; no cloud request is made by setup."}</span>
              </li>
              <li className="flex gap-2">
                {modes.includes("byok") ? <KeyRound size={15} className="mt-0.5 shrink-0 text-indigo-600" /> : <CircleAlert size={15} className="mt-0.5 shrink-0 text-slate-400" />}
                <span><strong className="font-medium text-slate-800">BYOK:</strong> {modes.includes("byok") ? "selected; add keys in Settings — no secret was entered here and keys are never returned to the interface." : "not selected."}</span>
              </li>
              <li className="flex gap-2">
                {modes.includes("local") ? <Laptop size={15} className="mt-0.5 shrink-0 text-indigo-600" /> : <CircleAlert size={15} className="mt-0.5 shrink-0 text-slate-400" />}
                <span><strong className="font-medium text-slate-800">Local:</strong> {modes.includes("local") ? (assessment ? `hardware checked on this device; ${assessment.models.filter((model) => model.installed).length} model(s) installed.` : "selected; hardware check was skipped or unavailable.") : "not selected."}</span>
              </li>
            </ul>
          </Card>
          <InstallationGuidance />
        </div>
      )}
    </OnboardingShell>
  );
}
