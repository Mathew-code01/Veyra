// ============================================================================
// FILE: shared/onboarding/state.ts
//
// PURPOSE:
// Canonical, versioned first-run setup state. The same module is used by the
// renderer (to resume and persist setup) and by the Electron main process
// (to gate session creation until setup is complete).
//
// DESIGN RULES:
// - Step completion is recorded only when the user actually advances past a
//   step. Merely opening a step never marks it complete.
// - Persisted values are normalized on every read. A malformed, outdated or
//   partially written record must never prevent the app from starting.
// - Step IDs (not array indexes) are stored so a future step can be inserted
//   without corrupting existing progress.
// ============================================================================

export const ONBOARDING_STEP_IDS = [
  "welcome",
  "account",
  "ai",
  "privacy",
  "finish",
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number];

export const ONBOARDING_MODES = ["cloud", "byok", "local"] as const;

export type OnboardingMode = (typeof ONBOARDING_MODES)[number];

export const ONBOARDING_STATE_VERSION = 2;

export const ONBOARDING_LAST_STEP = ONBOARDING_STEP_IDS.length - 1;

export interface OnboardingRecord {
  readonly version: typeof ONBOARDING_STATE_VERSION;
  readonly step: number;
  readonly visitedSteps: readonly OnboardingStepId[];
  readonly completedSteps: readonly OnboardingStepId[];
  readonly modes: readonly OnboardingMode[];
  readonly authenticated: boolean;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly completedAt?: string;
}

export interface NormalizedOnboarding {
  readonly record: OnboardingRecord;
  /** True when the input was missing, outdated or needed repair. */
  readonly changed: boolean;
}

const STEP_SET: ReadonlySet<string> = new Set(ONBOARDING_STEP_IDS);
const MODE_SET: ReadonlySet<string> = new Set(ONBOARDING_MODES);

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isOnboardingStepId(value: unknown): value is OnboardingStepId {
  return typeof value === "string" && STEP_SET.has(value);
}

export function isOnboardingMode(value: unknown): value is OnboardingMode {
  return typeof value === "string" && MODE_SET.has(value);
}

/** Remove duplicates/unknown values and restore the canonical step order. */
export function normalizeStepList(value: unknown): OnboardingStepId[] {
  if (!Array.isArray(value)) return [];
  const selected = new Set(value.filter(isOnboardingStepId));
  return ONBOARDING_STEP_IDS.filter((id) => selected.has(id));
}

/** Remove duplicates/unknown modes and keep at most two selectable paths. */
export function normalizeOnboardingModes(value: unknown): OnboardingMode[] {
  if (!Array.isArray(value)) return [];
  const selected = new Set(value.filter(isOnboardingMode));
  return ONBOARDING_MODES.filter((mode) => selected.has(mode)).slice(0, 2);
}

/**
 * Completed steps are always a contiguous prefix. A record that claims a later
 * step without completing the earlier ones is treated as damaged instead of
 * silently skipping part of setup.
 */
function contiguousPrefix(steps: readonly OnboardingStepId[]): OnboardingStepId[] {
  const completed: OnboardingStepId[] = [];
  for (const id of ONBOARDING_STEP_IDS) {
    if (!steps.includes(id)) break;
    completed.push(id);
  }
  return completed;
}

function clampStep(value: unknown, maximum: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(Math.max(Math.trunc(numeric), 0), Math.min(maximum, ONBOARDING_LAST_STEP));
}

function validTimestamp(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : fallback;
}

export function createOnboardingRecord(now: Date = new Date()): OnboardingRecord {
  const timestamp = now.toISOString();
  return {
    version: ONBOARDING_STATE_VERSION,
    step: 0,
    visitedSteps: [],
    completedSteps: [],
    modes: [],
    authenticated: false,
    startedAt: timestamp,
    updatedAt: timestamp,
  };
}

/**
 * Normalize any persisted value into a usable record.
 *
 * Unknown versions are treated as a fresh setup rather than guessing at a
 * schema from a newer build. Legacy v1 values are migrated separately through
 * `migrateLegacyOnboarding`.
 */
export function normalizeOnboardingRecord(
  value: unknown,
  now: Date = new Date(),
): NormalizedOnboarding {
  const fresh = createOnboardingRecord(now);
  if (!isRecordObject(value)) {
    return { record: fresh, changed: true };
  }

  const version = value.version;
  if (version !== ONBOARDING_STATE_VERSION) {
    return { record: fresh, changed: true };
  }

  const startedAt = validTimestamp(value.startedAt, fresh.startedAt);
  let updatedAt = validTimestamp(value.updatedAt, startedAt);
  if (Date.parse(updatedAt) < Date.parse(startedAt)) updatedAt = startedAt;

  const visitedSteps = normalizeStepList(value.visitedSteps);
  const completedAt =
    typeof value.completedAt === "string" && Number.isFinite(Date.parse(value.completedAt))
      ? new Date(Date.parse(value.completedAt)).toISOString()
      : undefined;

  const completedSteps = completedAt
    ? [...ONBOARDING_STEP_IDS]
    : contiguousPrefix(normalizeStepList(value.completedSteps));

  const maximumStep = completedAt ? ONBOARDING_LAST_STEP : completedSteps.length;
  const step = completedAt
    ? ONBOARDING_LAST_STEP
    : clampStep(value.step, maximumStep);

  const record: OnboardingRecord = {
    version: ONBOARDING_STATE_VERSION,
    step,
    visitedSteps,
    completedSteps,
    modes: normalizeOnboardingModes(value.modes),
    authenticated: value.authenticated === true,
    startedAt,
    updatedAt,
    ...(completedAt ? { completedAt } : {}),
  };

  return { record, changed: stableSerialize(record) !== stableSerialize(value) };
}

function stableSerialize(value: unknown): string {
  return JSON.stringify(value, (_key, nested) => {
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      return Object.fromEntries(
        Object.entries(nested as Record<string, unknown>).sort(([left], [right]) =>
          left.localeCompare(right),
        ),
      );
    }
    return nested;
  });
}

export interface LegacyOnboardingInput {
  readonly step?: unknown;
  readonly modes?: unknown;
  readonly setupComplete?: unknown;
}

/**
 * Migrate the pre-v2 keys used by 0.5.8 builds.
 *
 * The legacy wizard persisted the step only after a successful Continue, so
 * steps before the saved index are treated as completed. Merely visiting a
 * step was never persisted.
 */
export function migrateLegacyOnboarding(
  legacy: LegacyOnboardingInput,
  now: Date = new Date(),
): OnboardingRecord {
  const base = createOnboardingRecord(now);
  if (legacy.setupComplete === true) {
    return {
      ...base,
      step: ONBOARDING_LAST_STEP,
      visitedSteps: [...ONBOARDING_STEP_IDS],
      completedSteps: [...ONBOARDING_STEP_IDS],
      modes: normalizeOnboardingModes(legacy.modes),
      completedAt: base.startedAt,
    };
  }

  const step = clampStep(legacy.step, ONBOARDING_LAST_STEP);
  const completedSteps = ONBOARDING_STEP_IDS.slice(0, step);
  return {
    ...base,
    step,
    visitedSteps: ONBOARDING_STEP_IDS.slice(0, Math.min(step + 1, ONBOARDING_STEP_IDS.length)),
    completedSteps,
    modes: normalizeOnboardingModes(legacy.modes),
  };
}

function touch(record: OnboardingRecord, now: Date, patch: Partial<OnboardingRecord>): OnboardingRecord {
  return {
    ...record,
    ...patch,
    version: ONBOARDING_STATE_VERSION,
    updatedAt: now.toISOString(),
  };
}

export function withStep(record: OnboardingRecord, step: number, now: Date = new Date()): OnboardingRecord {
  if (record.completedAt) return record;
  const nextStep = clampStep(step, record.completedSteps.length);
  const visited = record.visitedSteps.includes(ONBOARDING_STEP_IDS[nextStep])
    ? record.visitedSteps
    : [...record.visitedSteps, ONBOARDING_STEP_IDS[nextStep]];
  return touch(record, now, { step: nextStep, visitedSteps: visited });
}

/** Record that the current step was finished and move to the next step. */
export function completeCurrentStep(
  record: OnboardingRecord,
  now: Date = new Date(),
): OnboardingRecord {
  if (record.completedAt) return record;
  const current = ONBOARDING_STEP_IDS[record.step];
  if (!current) return record;
  const completedSteps = contiguousPrefix([...record.completedSteps, current]);
  const nextStep = Math.min(completedSteps.length, ONBOARDING_LAST_STEP);
  const visitedSteps = [...record.visitedSteps, ONBOARDING_STEP_IDS[nextStep]]
    .filter((id, index, all) => all.indexOf(id) === index);
  return touch(record, now, {
    step: nextStep,
    completedSteps,
    visitedSteps,
  });
}

export function withModes(
  record: OnboardingRecord,
  modes: unknown,
  now: Date = new Date(),
): OnboardingRecord {
  return touch(record, now, { modes: normalizeOnboardingModes(modes) });
}

export function withAuthentication(
  record: OnboardingRecord,
  authenticated: boolean,
  now: Date = new Date(),
): OnboardingRecord {
  return touch(record, now, { authenticated });
}

export function completeOnboardingRecord(
  record: OnboardingRecord,
  now: Date = new Date(),
): OnboardingRecord {
  return {
    ...record,
    version: ONBOARDING_STATE_VERSION,
    step: ONBOARDING_LAST_STEP,
    visitedSteps: [...ONBOARDING_STEP_IDS],
    completedSteps: [...ONBOARDING_STEP_IDS],
    updatedAt: now.toISOString(),
    completedAt: now.toISOString(),
  };
}

export function isOnboardingComplete(record: OnboardingRecord | undefined | null): boolean {
  return Boolean(record && typeof record.completedAt === "string");
}

export function onboardingProgress(record: OnboardingRecord): number {
  return Math.round((record.completedSteps.length / ONBOARDING_STEP_IDS.length) * 100);
}

/**
 * Facts the Electron main process can verify on its own. The renderer combines
 * these with live platform/provider status for its route access matrix.
 */
export interface MainAccessFacts {
  readonly initialized: boolean;
  readonly activeProfileId?: string;
  readonly secureStorageAvailable: boolean;
  readonly updateRequired: boolean;
}

export interface AppAccessSnapshot {
  readonly onboarding: OnboardingRecord | null;
  readonly facts: MainAccessFacts;
}
