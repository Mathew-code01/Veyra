// client/src/pages/Onboarding/onboardingFlow.ts
//
// Pure first-run setup logic. Kept separate from React so the transition and
// mode rules can be unit tested without mounting the renderer.

import {
  validateAiModeSelection,
  type AiModeSelection,
} from "../../../../shared/validation/aiModes";

export type OnboardingStepId = "welcome" | "account" | "ai" | "privacy" | "finish";

export interface OnboardingStep {
  readonly id: OnboardingStepId;
  readonly label: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly description: string;
}

/** Fixed order: the `/ai-setup` route opens the step at index 2. */
export const ONBOARDING_STEPS: readonly OnboardingStep[] = Object.freeze([
  {
    id: "welcome",
    label: "Welcome",
    eyebrow: "First-time setup",
    title: "Meet VEYRA",
    description:
      "A desktop workspace for interview practice and contextual help. Choose how AI assistance should work here — you can change these choices later in Settings.",
  },
  {
    id: "account",
    label: "Account",
    eyebrow: "Optional account",
    title: "Connect your VEYRA account",
    description:
      "Sign in only if you want VEYRA Cloud (subscription or credits). Local models and your own provider keys do not require an account.",
  },
  {
    id: "ai",
    label: "AI setup",
    eyebrow: "AI setup",
    title: "Prepare AI on this device",
    description:
      "We inspect this computer for the built-in local model catalogue. The assessment stays on your device and does not run a speed benchmark or make a cloud request.",
  },
  {
    id: "privacy",
    label: "Privacy",
    eyebrow: "Privacy",
    title: "You decide when capture starts",
    description:
      "Microphone, screen context and notifications are off until you start a feature that needs them. Review the current state below and change it any time in Settings.",
  },
  {
    id: "finish",
    label: "Finish",
    eyebrow: "Almost done",
    title: "Your setup is ready",
    description:
      "Review what was configured. Anything you skipped can be completed later from Settings or the Account page.",
  },
]);

export type OnboardingMode = "cloud" | "byok" | "local";

export const ONBOARDING_MODES: readonly OnboardingMode[] = Object.freeze([
  "cloud",
  "byok",
  "local",
]);

export const SETUP_COMPLETE_KEY = "veyra.firstLaunch.setupComplete";
export const MODE_PREFERENCE_KEY = "veyra.onboarding.modes";
export const ONBOARDING_DRAFT_KEY = "veyra.onboarding.draft";
const LEGACY_ONBOARDING_PROGRESS_KEY = "veyra:onboarding-step";
const LEGACY_ONBOARDING_MODES_KEY = "veyra:onboarding-draft-modes";
const ONBOARDING_DRAFT_VERSION = 1;

type OnboardingStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface OnboardingDraft {
  readonly step: number;
  readonly modes: readonly OnboardingMode[];
  readonly updatedAt: number;
}

export interface OnboardingState {
  readonly step: number;
  readonly modes: readonly OnboardingMode[];
  readonly authenticated: boolean;
}

export type OnboardingValidation =
  | { readonly ok: true; readonly selection: AiModeSelection }
  | {
      readonly ok: false;
      readonly code: "NO_MODE_SELECTED" | "TOO_MANY_MODES";
      readonly message: string;
    };

export interface AdvanceResult {
  readonly ok: boolean;
  readonly nextStep: number;
  readonly message?: string;
}

export interface FinishReadiness {
  readonly ok: boolean;
  readonly message?: string;
}

/** Remove duplicates and unknown values, preserving the canonical order. */
export function normalizeModes(value: unknown): OnboardingMode[] {
  if (!Array.isArray(value)) return [];
  const selected = new Set(value.filter((mode): mode is OnboardingMode =>
    ONBOARDING_MODES.includes(mode as OnboardingMode),
  ));
  return ONBOARDING_MODES.filter((mode) => selected.has(mode));
}

/**
 * Onboarding never asks for a subscription flag: that state is authoritative
 * on the VEYRA Platform and is managed on the Account page. "Cloud" here means
 * the credits path, which is the account-backed mode the app can request.
 */
export function toAiModeSelection(modes: readonly OnboardingMode[]): AiModeSelection {
  const normalized = normalizeModes(modes);
  return {
    subscription: false,
    credits: normalized.includes("cloud"),
    byok: normalized.includes("byok"),
    local: normalized.includes("local"),
  };
}

export function validateOnboardingModes(modes: readonly OnboardingMode[]): OnboardingValidation {
  const selection = toAiModeSelection(modes);
  const result = validateAiModeSelection(selection);
  if (result.ok) return { ok: true, selection };
  if (result.code === "NO_MODE_SELECTED") {
    return {
      ok: false,
      code: "NO_MODE_SELECTED",
      message: "Choose at least one way to run AI assistance.",
    };
  }
  return {
    ok: false,
    code: "TOO_MANY_MODES",
    message: "Choose at most two of Cloud, BYOK and Local. An active subscription is standalone and is managed in Account.",
  };
}

export function requiresAccount(modes: readonly OnboardingMode[]): boolean {
  return normalizeModes(modes).includes("cloud");
}

export function needsLocalSetup(modes: readonly OnboardingMode[]): boolean {
  return normalizeModes(modes).includes("local");
}

export function clampStep(step: number): number {
  if (!Number.isFinite(step)) return 0;
  return Math.min(Math.max(Math.trunc(step), 0), ONBOARDING_STEPS.length - 1);
}

/** Advance one step, blocking only where the choice requires it. */
export function advanceOnboarding(state: OnboardingState): AdvanceResult {
  const current = clampStep(state.step);
  if (current === ONBOARDING_STEPS.length - 1) {
    return { ok: true, nextStep: current };
  }
  const validation = validateOnboardingModes(state.modes);
  if (!validation.ok) return { ok: false, nextStep: current, message: validation.message };

  if (
    ONBOARDING_STEPS[current].id === "account" &&
    requiresAccount(state.modes) &&
    !state.authenticated
  ) {
    return {
      ok: false,
      nextStep: current,
      message: "VEYRA Cloud needs a signed-in account. Sign in, or go back and choose BYOK or Local to continue without an account.",
    };
  }
  return { ok: true, nextStep: current + 1 };
}

export function retreatOnboarding(step: number): number {
  return Math.max(0, clampStep(step) - 1);
}

export function canFinish(state: OnboardingState): FinishReadiness {
  const validation = validateOnboardingModes(state.modes);
  if (!validation.ok) return { ok: false, message: validation.message };
  if (requiresAccount(state.modes) && !state.authenticated) {
    return {
      ok: false,
      message: "Sign in to use VEYRA Cloud, or choose BYOK or Local to finish without an account.",
    };
  }
  return { ok: true };
}

/**
 * The desktop default execution mode is already local-only. We only need to
 * write it explicitly when Local is the single selected path; mixed BYOK or
 * cloud preferences are left for Settings/Account where the user can verify
 * credentials and account policy before enabling external processing.
 */
export function suggestedExecutionMode(
  modes: readonly OnboardingMode[],
): "local-only" | undefined {
  const normalized = normalizeModes(modes);
  return normalized.length === 1 && normalized[0] === "local" ? "local-only" : undefined;
}

export function isSetupComplete(): boolean {
  const storage = getOnboardingStorage();
  if (!storage) return false;
  try {
    return storage.getItem(SETUP_COMPLETE_KEY) === "true";
  } catch {
    return false;
  }
}

export function readOnboardingDraft(
  storage = getOnboardingStorage(),
): OnboardingDraft | null {
  if (!storage) return null;
  try {
    if (storage.getItem(SETUP_COMPLETE_KEY) === "true") return null;

    const saved = storage.getItem(ONBOARDING_DRAFT_KEY);
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        !("version" in parsed) ||
        parsed.version !== ONBOARDING_DRAFT_VERSION ||
        !("step" in parsed) ||
        typeof parsed.step !== "number" ||
        !Number.isInteger(parsed.step) ||
        parsed.step < 0 ||
        parsed.step >= ONBOARDING_STEPS.length ||
        !("modes" in parsed) ||
        !("updatedAt" in parsed) ||
        typeof parsed.updatedAt !== "number" ||
        !Number.isFinite(parsed.updatedAt)
      ) {
        return null;
      }
      return {
        step: parsed.step,
        modes: normalizeModes(parsed.modes),
        updatedAt: parsed.updatedAt,
      };
    }

    const legacyStep = storage.getItem(LEGACY_ONBOARDING_PROGRESS_KEY);
    const legacyModes = storage.getItem(LEGACY_ONBOARDING_MODES_KEY);
    if (legacyStep === null && legacyModes === null) return null;
    const stepValue = legacyStep === null ? 0 : Number(legacyStep);
    const draft: OnboardingDraft = {
      step: Number.isInteger(stepValue) ? clampStep(stepValue) : 0,
      modes: parseModes(legacyModes),
      updatedAt: Date.now(),
    };
    if (saveOnboardingDraft(draft, storage)) {
      removeLegacyOnboardingDraft(storage);
    }
    return draft;
  } catch {
    return null;
  }
}

export function saveOnboardingDraft(
  draft: Pick<OnboardingDraft, "step" | "modes">,
  storage = getOnboardingStorage(),
): boolean {
  if (!storage) return false;
  const record = {
    version: ONBOARDING_DRAFT_VERSION,
    step: clampStep(draft.step),
    modes: normalizeModes(draft.modes),
    updatedAt: Date.now(),
  };
  try {
    storage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify(record));
  } catch {
    return false;
  }
  removeLegacyOnboardingDraft(storage);
  return true;
}

export function clearOnboardingDraft(
  storage = getOnboardingStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(ONBOARDING_DRAFT_KEY);
    removeLegacyOnboardingDraft(storage);
    return true;
  } catch {
    return false;
  }
}

export function readModesPreference(): OnboardingMode[] {
  const storage = getOnboardingStorage();
  if (!storage) return [];
  try {
    return normalizeModes(
      JSON.parse(storage.getItem(MODE_PREFERENCE_KEY) ?? "[]"),
    );
  } catch {
    return [];
  }
}

export function persistOnboardingPreferences(
  modes: readonly OnboardingMode[],
  storage = getOnboardingStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(MODE_PREFERENCE_KEY, JSON.stringify(normalizeModes(modes)));
    storage.setItem(SETUP_COMPLETE_KEY, "true");
  } catch {
    return false;
  }
  clearOnboardingDraft(storage);
  return true;
}

function parseModes(value: string | null): OnboardingMode[] {
  if (value === null) return [];
  try {
    return normalizeModes(JSON.parse(value));
  } catch {
    return [];
  }
}

function removeLegacyOnboardingDraft(storage: OnboardingStorage): void {
  try {
    storage.removeItem(LEGACY_ONBOARDING_PROGRESS_KEY);
    storage.removeItem(LEGACY_ONBOARDING_MODES_KEY);
  } catch {
    // The versioned draft is already saved; leftover legacy keys are ignored.
  }
}

function getOnboardingStorage(): OnboardingStorage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
