import { useCallback, useEffect, useRef, useState } from "react";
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

import { useAccess } from "@/app/access";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { InstallationGuidance } from "@/components/onboarding/InstallationGuidance";
import { LocalSetupPanel } from "@/components/onboarding/LocalSetupPanel";
import { ModeSelector } from "@/components/onboarding/ModeSelector";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { PermissionPrivacyPanel } from "@/components/onboarding/PermissionPrivacyPanel";
import { friendlyErrorMessage } from "@/lib/errors";
import type { HardwareAssessmentResponse, ModelInstallProgress } from "../../../../shared/types/hardware";
import {
  completeCurrentStep,
  completeOnboardingRecord,
  withAuthentication,
  withModes,
  withStep,
  type OnboardingRecord,
} from "@shared/onboarding/state";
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
  errorMessage,
  needsLocalSetup,
  persistOnboardingPreferences,
  requiresAccount,
  retreatOnboarding,
  suggestedExecutionMode,
} from "./onboardingFlow";

const STEP_ICONS = [Sparkles, UserRound, WandSparkles, ShieldCheck, CheckCircle2] as const;

type LoadState = HardwareLoadResult | { readonly state: "idle" | "loading" };

export function Onboarding() {
  const navigate = useNavigate();
  const { loading, onboarding, saveOnboarding, refresh } = useAccess();

  const recordRef = useRef<OnboardingRecord>(onboarding);
  const [authenticated, setAuthenticated] = useState(onboarding.authenticated);
  const [accountEmail, setAccountEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [warning, setWarning] = useState("");
  const [saved, setSaved] = useState(true);
  const [finished, setFinished] = useState(false);
  const [load, setLoad] = useState<LoadState>({ state: "idle" });
  const [assessment, setAssessment] = useState<HardwareAssessmentResponse>();
  const [progress, setProgress] = useState<ModelInstallProgress>();
  const [installing, setInstalling] = useState("");

  useEffect(() => {
    recordRef.current = onboarding;
  }, [onboarding]);

  useEffect(() => {
    setAuthenticated(onboarding.authenticated);
  }, [onboarding.authenticated]);

  /**
   * Persist a mutation through the access provider (main process + mirror).
   * The returned record becomes the newest value for subsequent actions.
   */
  const commit = useCallback(
    async (
      next: OnboardingRecord,
      options: { quiet?: boolean; deferActivation?: boolean } = {},
    ) => {
      recordRef.current = next;
      const result = await saveOnboarding(next, {
        deferActivation: options.deferActivation,
      });
      recordRef.current = result.record;
      setSaved(result.target !== "none");
      if (result.target === "none" && !options.quiet) {
        setError(
          "VEYRA could not save your setup progress on this device. Check that the app can write to your user data folder, then try again.",
        );
      }
      return result;
    },
    [saveOnboarding],
  );

  useEffect(() => {
    let active = true;
    const check = async () => {
      if (!window.veyra?.platform?.getState) return;
      try {
        const state = await window.veyra.platform.getState();
        if (!active) return;
        setAuthenticated(state.authenticated);
        setAccountEmail(state.user?.email ?? "");
        if (state.authenticated && !recordRef.current.authenticated) {
          void commit(withAuthentication(recordRef.current, true), { quiet: true });
        }
      } catch {
        // Platform outage must not block local or BYOK setup.
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, [commit]);

  useEffect(() => subscribeHardwareInstallProgress(setProgress), []);

  const openWorkspace = useCallback(async () => {
    await refresh();
    navigate("/", { replace: true });
  }, [navigate, refresh]);

  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(() => void openWorkspace(), 1400);
    return () => window.clearTimeout(timer);
  }, [finished, openWorkspace]);

  const loadAssessment = useCallback(async (forceRefresh = false) => {
    setLoad({ state: "loading" });
    setError("");
    try {
      const result = await loadHardwareAssessment({ forceRefresh });
      setLoad(result);
      setAssessment(result.state === "ready" || result.state === "partial" ? result.assessment : undefined);
    } catch (cause) {
      setLoad({
        state: "error",
        error: friendlyErrorMessage(cause, "Hardware assessment could not be loaded."),
      });
      setAssessment(undefined);
    }
  }, []);

  const stepId = ONBOARDING_STEPS[onboarding.step]?.id ?? "welcome";

  useEffect(() => {
    if (stepId === "ai" && load.state === "idle") void loadAssessment();
  }, [stepId, load.state, loadAssessment]);

  const signIn = async () => {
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
      await commit(withAuthentication(recordRef.current, result.authenticated));
      setNotice("Signed in with your VEYRA account. Cloud usage remains governed by account policy.");
    } catch (cause) {
      setError(
        friendlyErrorMessage(
          cause,
          "Sign-in did not complete. Check your connection and try again, or continue with another mode.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const cancelSignIn = () => {
    void window.veyra?.platform?.cancelBrowserSignIn?.()?.catch(() => undefined);
    setBusy(false);
    setError("Sign-in was cancelled. You can retry or continue with another mode.");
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
      setError(friendlyErrorMessage(cause, "Model installation failed. You can retry here or in Settings."));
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
      setError(friendlyErrorMessage(cause, "Could not remove this model."));
    }
  };

  const goNext = () => {
    setError("");
    setNotice("");
    setWarning("");
    const current = recordRef.current;
    const result = advanceOnboarding({
      step: current.step,
      modes: current.modes,
      authenticated,
    });
    if (!result.ok) {
      setError(result.message ?? "Complete this step before continuing.");
      return;
    }
    void commit(completeCurrentStep(current));
  };

  const goBack = () => {
    setError("");
    setNotice("");
    setWarning("");
    const current = recordRef.current;
    void commit(withStep(current, retreatOnboarding(current.step)), { quiet: true });
  };

  const finish = async (force = false) => {
    const current = recordRef.current;
    const ready = canFinish({ step: current.step, modes: current.modes, authenticated });
    if (!ready.ok) {
      setError(ready.message ?? "Finish setup is not available yet.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");

    let warningMessage = "";
    const executionMode = suggestedExecutionMode(current.modes);
    if (!force && executionMode) {
      try {
        if (!window.veyra?.providers?.setExecutionMode) {
          warningMessage =
            "This environment could not confirm the desktop execution-mode setting. Local-only remains the desktop default.";
        } else {
          const result = await window.veyra.providers.setExecutionMode({ mode: executionMode });
          if (!result?.success) {
            warningMessage =
              "The desktop execution-mode preference could not be saved. You can set local-only in Settings.";
          }
        }
      } catch (cause) {
        warningMessage = friendlyErrorMessage(
          cause,
          "The desktop execution-mode preference could not be saved. You can set local-only in Settings.",
        );
      }
    }

    setBusy(false);
    if (warningMessage && !force) {
      setWarning(warningMessage);
      return;
    }
    setWarning("");

    persistOnboardingPreferences(current.modes);
    const result = await commit(completeOnboardingRecord(current), {
      deferActivation: true,
    });
    if (result.target === "none") return;

    setSaved(true);
    setFinished(true);
  };

  const continueLabel =
    stepId === "account" && !authenticated
      ? "Continue without an account"
      : stepId === "ai"
        ? "Continue (models optional)"
        : stepId === "finish"
          ? "Finish setup"
          : "Continue";

  if (loading) {
    return <OnboardingBoot />;
  }

  if (finished) {
    return (
      <SetupComplete
        modes={onboarding.modes}
        authenticated={authenticated}
        onOpen={() => void openWorkspace()}
      />
    );
  }

  const Icon = STEP_ICONS[onboarding.step] ?? Sparkles;

  return (
    <OnboardingShell
      step={onboarding.step}
      icon={<Icon size={22} />}
      error={error}
      notice={notice}
      busy={busy}
      saved={saved}
      onBack={onboarding.step > 0 ? goBack : undefined}
      onContinue={stepId === "finish" ? () => void finish() : goNext}
      continueLabel={continueLabel}
      footer={
        warning && stepId === "finish" ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/25 bg-warning-surface p-3 text-sm text-warning">
            <CircleAlert size={16} className="shrink-0" />
            <span className="flex-1">{warning}</span>
            <Button size="sm" variant="outline" onClick={() => void finish(true)}>
              Finish anyway
            </Button>
          </div>
        ) : undefined
      }
    >
      {stepId === "welcome" && (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-surface p-3">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                <WandSparkles size={14} className="text-brand-strong" /> Practice out loud
              </p>
              <p className="mt-1 text-[11px] leading-5 text-ink-soft">
                Rehearse role-specific questions, save answers locally and review structured
                feedback.
              </p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-3">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                <Sparkles size={14} className="text-brand-strong" /> Live copilot
              </p>
              <p className="mt-1 text-[11px] leading-5 text-ink-soft">
                Keep grounded talking points at hand during an interview, tied to evidence you
                added.
              </p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-3">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                <ShieldCheck size={14} className="text-brand-strong" /> You stay in control
              </p>
              <p className="mt-1 text-[11px] leading-5 text-ink-soft">
                Microphone, screen context and external AI requests start only when you choose
                them.
              </p>
            </div>
          </div>

          <div>
            <h2 className="text-sm font-semibold text-ink">
              How should AI assistance run?
            </h2>
            <p className="mt-1 text-xs leading-5 text-ink-soft">
              Pick one or two paths. Local models and your own provider keys work without a VEYRA
              account; nothing is chosen for you automatically.
            </p>
            <div className="mt-3">
              <ModeSelector
                selected={onboarding.modes}
                onChange={(modes) => {
                  setError("");
                  setNotice("");
                  void commit(withModes(recordRef.current, modes), { quiet: true });
                }}
                disabled={busy}
              />
            </div>
          </div>
          {needsLocalSetup(onboarding.modes) && !requiresAccount(onboarding.modes) && (
            <p className="flex items-center gap-2 rounded-xl border border-success/20 bg-success-surface px-3 py-2 text-xs text-success">
              <Laptop size={15} /> Local-only is selected — no account or cloud sign-in is required.
            </p>
          )}
        </div>
      )}

      {stepId === "account" && (
        <div className="space-y-3">
          {authenticated ? (
            <Card className="p-4">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-soft text-brand-strong">
                  <UserRound size={18} />
                </span>
                <div>
                  <p className="text-sm font-medium text-ink">
                    Signed in as {accountEmail || "your VEYRA account"}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-ink-soft">
                    Cloud execution remains off until account policy and explicit consent allow it.
                  </p>
                </div>
              </div>
            </Card>
          ) : (
            <>
              <Button className="w-full" disabled={busy} onClick={() => void signIn()}>
                <Cloud size={16} /> {busy ? "Opening secure sign-in…" : "Sign in or create an account"}
              </Button>
              <p className="text-center text-xs leading-5 text-ink-soft">
                Authentication opens in your system browser and uses your VEYRA Website account.
                Sessions are stored with OS-backed secure storage.
              </p>
              {busy && (
                <button
                  type="button"
                  className="w-full rounded-lg py-2 text-sm text-ink-soft hover:bg-muted hover:text-ink"
                  onClick={cancelSignIn}
                >
                  Cancel sign-in
                </button>
              )}
            </>
          )}
          {requiresAccount(onboarding.modes) && !authenticated && (
            <p role="status" className="flex gap-2 rounded-xl border border-warning/25 bg-warning-surface p-3 text-xs leading-5 text-warning">
              <CircleAlert size={15} className="mt-0.5 shrink-0" />
              VEYRA Cloud is selected. Sign in, or go back and choose BYOK or Local to continue
              without an account.
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={() => navigate("/account")}>
              Account settings
            </Button>
            <Button size="sm" variant="ghost" onClick={() => navigate("/settings?section=ai")}>
              Provider &amp; key settings
            </Button>
          </div>
        </div>
      )}

      {stepId === "ai" && (
        <div>
          {needsLocalSetup(onboarding.modes) ? (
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
              onOpenSettings={() => navigate("/settings?section=ai")}
            />
          ) : (
            <div className="space-y-3">
              <Card className="p-4 text-sm leading-6 text-ink-soft">
                Local models are not part of your current selection. You can continue now and
                enable them later in Settings; no hardware scan or model download is required for
                Cloud or BYOK.
              </Card>
              {installing && (
                <button
                  type="button"
                  className="text-xs text-ink-soft underline"
                  onClick={() => void cancelHardwareInstall(installing)}
                >
                  Cancel model installation
                </button>
              )}
              {installing && progress?.phase === "verifying" && (
                <p className="sr-only" aria-live="polite">
                  Verifying downloaded model integrity.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {stepId === "privacy" && <PermissionPrivacyPanel />}

      {stepId === "finish" && (
        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-ink">What you chose</h2>
            <ul className="mt-3 space-y-2 text-xs leading-5 text-ink-soft">
              <li className="flex gap-2">
                {onboarding.modes.includes("cloud") ? (
                  <Cloud size={15} className="mt-0.5 shrink-0 text-brand-strong" />
                ) : (
                  <CircleAlert size={15} className="mt-0.5 shrink-0 text-ink-faint" />
                )}
                <span>
                  <strong className="font-medium text-ink">VEYRA Cloud:</strong>{" "}
                  {onboarding.modes.includes("cloud")
                    ? authenticated
                      ? "account connected; execution still requires policy and consent."
                      : "selected but not signed in — finish is blocked until you sign in or change modes."
                    : "not selected; no cloud request is made by setup."}
                </span>
              </li>
              <li className="flex gap-2">
                {onboarding.modes.includes("byok") ? (
                  <KeyRound size={15} className="mt-0.5 shrink-0 text-brand-strong" />
                ) : (
                  <CircleAlert size={15} className="mt-0.5 shrink-0 text-ink-faint" />
                )}
                <span>
                  <strong className="font-medium text-ink">BYOK:</strong>{" "}
                  {onboarding.modes.includes("byok")
                    ? "selected; add keys in Settings — no secret was entered here and keys are never returned to the interface."
                    : "not selected."}
                </span>
              </li>
              <li className="flex gap-2">
                {onboarding.modes.includes("local") ? (
                  <Laptop size={15} className="mt-0.5 shrink-0 text-brand-strong" />
                ) : (
                  <CircleAlert size={15} className="mt-0.5 shrink-0 text-ink-faint" />
                )}
                <span>
                  <strong className="font-medium text-ink">Local:</strong>{" "}
                  {onboarding.modes.includes("local")
                    ? assessment
                      ? `hardware checked on this device; ${assessment.models.filter((model) => model.installed).length} model(s) installed.`
                      : "selected; hardware check was skipped or unavailable."
                    : "not selected."}
                </span>
              </li>
            </ul>
          </Card>
          <InstallationGuidance />
        </div>
      )}
    </OnboardingShell>
  );
}

function OnboardingBoot() {
  return (
    <div className="grid h-screen place-items-center bg-canvas" role="status" aria-live="polite">
      <p className="text-sm text-ink-soft">Restoring your setup…</p>
    </div>
  );
}

function SetupComplete({
  modes,
  authenticated,
  onOpen,
}: {
  readonly modes: readonly string[];
  readonly authenticated: boolean;
  readonly onOpen: () => void;
}) {
  return (
    <main className="grid h-screen place-items-center bg-canvas px-5 py-8 text-ink">
      <div className="veyra-enter w-full max-w-md text-center">
        <span className="veyra-success-mark mx-auto grid h-16 w-16 place-items-center rounded-full bg-success-surface text-success">
          <CheckCircle2 size={32} />
        </span>
        <p className="veyra-eyebrow mt-6">Setup complete</p>
        <h1 className="veyra-title mt-2 text-3xl">Your workspace is ready</h1>
        <p className="veyra-subtitle mt-3">
          {modes.length === 0
            ? "You can choose an AI path later in Settings."
            : `Saved on this device${authenticated ? " with your account connected" : ""}. You can change these choices at any time.`}
        </p>
        <div className="mt-6 flex justify-center">
          <Button onClick={onOpen}>Open workspace</Button>
        </div>
        <p className="mt-3 text-[11px] text-ink-faint">Opening automatically…</p>
      </div>
    </main>
  );
}
