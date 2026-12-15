// ============================================================================
// FILE: client/src/lib/onboarding.ts
//
// PURPOSE:
// Renderer-side onboarding persistence.
//
// The Electron main process owns the durable copy (`app.onboarding`). The
// renderer keeps a validated localStorage mirror so the wizard still works in a
// browser preview and so a main-process read failure cannot lose the current
// step. Legacy pre-v2 keys are migrated once.
// ============================================================================

import {
  isOnboardingComplete,
  isOnboardingMode,
  migrateLegacyOnboarding,
  normalizeOnboardingRecord,
  type LegacyOnboardingInput,
  type OnboardingMode,
  type OnboardingRecord,
} from "@shared/onboarding/state";

export const ONBOARDING_STATE_KEY = "veyra.onboarding.state.v2";
export const LEGACY_STEP_KEY = "veyra:onboarding-step";
export const LEGACY_DRAFT_MODES_KEY = "veyra:onboarding-draft-modes";
export const LEGACY_COMPLETE_KEY = "veyra.firstLaunch.setupComplete";
export const LEGACY_MODES_KEY = "veyra.onboarding.modes";

export type OnboardingLoadSource = "main" | "cache" | "legacy" | "fresh";

export interface OnboardingLoadResult {
  readonly record: OnboardingRecord;
  readonly source: OnboardingLoadSource;
  readonly repaired: boolean;
}

export type OnboardingPersistTarget = "main" | "cache" | "none";

export interface OnboardingPersistResult {
  readonly record: OnboardingRecord;
  readonly target: OnboardingPersistTarget;
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage failures; the main-process copy remains authoritative.
  }
}

function readCache(): OnboardingRecord | undefined {
  const raw = safeGet(ONBOARDING_STATE_KEY);
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    const normalized = normalizeOnboardingRecord(parsed);
    if (normalized.changed) writeCache(normalized.record);
    return normalized.record;
  } catch {
    safeRemove(ONBOARDING_STATE_KEY);
    return undefined;
  }
}

function readLegacy(): OnboardingRecord | undefined {
  const step = safeGet(LEGACY_STEP_KEY);
  const setupComplete = safeGet(LEGACY_COMPLETE_KEY);
  const modesRaw = safeGet(LEGACY_MODES_KEY) ?? safeGet(LEGACY_DRAFT_MODES_KEY);
  if (step === null && setupComplete === null && modesRaw === null) return undefined;

  let modes: OnboardingMode[] = [];
  if (modesRaw) {
    try {
      const parsed: unknown = JSON.parse(modesRaw);
      if (Array.isArray(parsed)) {
        modes = parsed.filter(
          (value): value is OnboardingMode => isOnboardingMode(value),
        );
      }
    } catch {
      modes = [];
    }
  }

  const legacy: LegacyOnboardingInput = {
    step: step === null ? 0 : Number(step),
    modes,
    setupComplete: setupComplete === "true",
  };
  return migrateLegacyOnboarding(legacy);
}

function writeCache(record: OnboardingRecord): boolean {
  const serialized = JSON.stringify(record);
  const cached = safeSet(ONBOARDING_STATE_KEY, serialized);
  // Keep the legacy completion flag in sync for any older screen or build
  // that still reads it. The v2 record remains the source of truth.
  if (isOnboardingComplete(record)) {
    safeSet(LEGACY_COMPLETE_KEY, "true");
    safeSet(LEGACY_MODES_KEY, JSON.stringify(record.modes));
  }
  return cached;
}

async function readMain(): Promise<OnboardingRecord | undefined> {
  try {
    if (!window.veyra?.app?.onboarding?.get) return undefined;
    const result = await window.veyra.app.onboarding.get();
    if (!result?.record) return undefined;
    const normalized = normalizeOnboardingRecord(result.record);
    return normalized.record;
  } catch {
    return undefined;
  }
}

async function writeMain(record: OnboardingRecord): Promise<boolean> {
  try {
    if (!window.veyra?.app?.onboarding?.save) return false;
    await window.veyra.app.onboarding.save(record);
    return true;
  } catch {
    return false;
  }
}

/**
 * Load setup progress, preferring the durable main-process copy.
 *
 * If the main copy is missing but a renderer cache or legacy record exists, the
 * record is migrated forward and immediately written back so a restart resumes
 * at the same place.
 */
export async function loadOnboardingRecord(): Promise<OnboardingLoadResult> {
  const main = await readMain();
  if (main) {
    writeCache(main);
    return { record: main, source: "main", repaired: false };
  }

  const cached = readCache();
  if (cached) {
    const saved = await writeMain(cached);
    return { record: cached, source: saved ? "main" : "cache", repaired: false };
  }

  const legacy = readLegacy();
  if (legacy) {
    const saved = await writeMain(legacy);
    writeCache(legacy);
    oldKeysCleanup();
    return { record: legacy, source: saved ? "main" : "legacy", repaired: true };
  }

  const fresh = normalizeOnboardingRecord(undefined).record;
  writeCache(fresh);
  return { record: fresh, source: "fresh", repaired: false };
}

/**
 * Persist the record to the main process and the local mirror. The result says
 * which copy succeeded so the wizard can warn honestly if nothing was saved.
 */
export async function persistOnboardingRecord(
  input: OnboardingRecord,
): Promise<OnboardingPersistResult> {
  const record = normalizeOnboardingRecord(input).record;
  const cacheSaved = writeCache(record);
  const mainSaved = await writeMain(record);
  return {
    record,
    target: mainSaved ? "main" : cacheSaved ? "cache" : "none",
  };
}

/** Remove only the superseded pointer keys; the v2 record is kept. */
function oldKeysCleanup(): void {
  safeRemove(LEGACY_STEP_KEY);
  safeRemove(LEGACY_DRAFT_MODES_KEY);
}
