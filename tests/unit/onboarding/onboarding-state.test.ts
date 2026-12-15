import { describe, expect, it } from "vitest";

import {
  completeCurrentStep,
  completeOnboardingRecord,
  createOnboardingRecord,
  isOnboardingComplete,
  migrateLegacyOnboarding,
  normalizeOnboardingRecord,
  ONBOARDING_LAST_STEP,
  ONBOARDING_STATE_VERSION,
  ONBOARDING_STEP_IDS,
  onboardingProgress,
  withAuthentication,
  withModes,
  withStep,
} from "../../../shared/onboarding/state";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const LATER = new Date("2026-12-15T10:05:00.000Z");

describe("onboarding state", () => {
  it("creates a fresh record at the welcome step with nothing completed", () => {
    const record = createOnboardingRecord(NOW);
    expect(record.version).toBe(ONBOARDING_STATE_VERSION);
    expect(record.step).toBe(0);
    expect(record.completedSteps).toEqual([]);
    expect(record.visitedSteps).toEqual([]);
    expect(record.modes).toEqual([]);
    expect(record.authenticated).toBe(false);
    expect(record.completedAt).toBeUndefined();
    expect(isOnboardingComplete(record)).toBe(false);
    expect(onboardingProgress(record)).toBe(0);
  });

  it("recovers from malformed or unknown-version state", () => {
    for (const malformed of [null, undefined, "garbage", 42, [], { version: 99 }, { foo: "bar" }]) {
      const result = normalizeOnboardingRecord(malformed, NOW);
      expect(result.changed).toBe(true);
      expect(result.record.step).toBe(0);
      expect(result.record.completedSteps).toEqual([]);
      expect(isOnboardingComplete(result.record)).toBe(false);
      expect(result.record.startedAt).toBe(NOW.toISOString());
    }
  });

  it("clamps a tampered step and repairs non-contiguous completed steps", () => {
    const result = normalizeOnboardingRecord(
      {
        version: ONBOARDING_STATE_VERSION,
        step: 4,
        visitedSteps: ["ai", "welcome", "bogus", "welcome"],
        completedSteps: ["welcome", "privacy", "account"],
        modes: ["local", "cloud", "local", "unknown"],
        authenticated: "yes",
        startedAt: "not-a-date",
        updatedAt: "also-not-a-date",
      },
      NOW,
    );

    expect(result.changed).toBe(true);
    // Only the contiguous prefix ending at "account" (index 1) counts.
    expect(result.record.completedSteps).toEqual(["welcome", "account"]);
    expect(result.record.step).toBe(2);
    expect(result.record.visitedSteps).toEqual(["welcome", "ai"]);
    expect(result.record.modes).toEqual(["cloud", "local"]);
    expect(result.record.authenticated).toBe(false);
    expect(result.record.startedAt).toBe(NOW.toISOString());
    expect(result.record.updatedAt).toBe(NOW.toISOString());
  });

  it("never lets a record claim completion past its completed steps", () => {
    const result = normalizeOnboardingRecord(
      {
        version: ONBOARDING_STATE_VERSION,
        step: 4,
        completedSteps: ["welcome"],
        visitedSteps: ["welcome"],
        modes: ["local"],
        authenticated: false,
        startedAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      },
      NOW,
    );
    expect(result.record.step).toBe(1);
    expect(result.record.completedSteps).toEqual(["welcome"]);
  });

  it("marks a step complete only when explicitly advanced", () => {
    let record = createOnboardingRecord(NOW);
    record = withModes(record, ["local"], NOW);
    record = withStep(record, 0, NOW);

    // Visiting / selecting modes does not complete the welcome step.
    expect(record.visitedSteps).toEqual(["welcome"]);
    expect(record.completedSteps).toEqual([]);

    record = completeCurrentStep(record, LATER);
    expect(record.completedSteps).toEqual(["welcome"]);
    expect(record.step).toBe(1);
    expect(record.visitedSteps).toEqual(["welcome", "account"]);
    expect(record.updatedAt).toBe(LATER.toISOString());
    expect(onboardingProgress(record)).toBe(20);
  });

  it("persists and resumes halfway through setup", () => {
    let record = createOnboardingRecord(NOW);
    record = withModes(record, ["byok"], NOW);
    record = completeCurrentStep(record, LATER); // welcome -> account
    record = completeCurrentStep(record, LATER); // account -> ai
    expect(record.step).toBe(2);
    expect(record.completedSteps).toEqual(["welcome", "account"]);

    // Simulate a restart: serialize, parse, normalize.
    const restored = normalizeOnboardingRecord(JSON.parse(JSON.stringify(record)), LATER);
    expect(restored.changed).toBe(false);
    expect(restored.record.step).toBe(2);
    expect(restored.record.completedSteps).toEqual(["welcome", "account"]);
    expect(restored.record.modes).toEqual(["byok"]);
    expect(isOnboardingComplete(restored.record)).toBe(false);

    // Going back preserves completed steps and cannot jump ahead past them.
    const back = withStep(restored.record, 0, LATER);
    expect(back.step).toBe(0);
    expect(back.completedSteps).toEqual(["welcome", "account"]);
    const jumped = withStep(restored.record, 4, LATER);
    expect(jumped.step).toBe(2);
  });

  it("tracks optional account authentication without making it a step", () => {
    let record = createOnboardingRecord(NOW);
    record = withAuthentication(record, true, LATER);
    expect(record.authenticated).toBe(true);
    expect(record.completedSteps).toEqual([]);
    record = withAuthentication(record, false, LATER);
    expect(record.authenticated).toBe(false);
  });

  it("completes all steps atomically with a timestamp", () => {
    let record = createOnboardingRecord(NOW);
    record = withModes(record, ["local"], NOW);
    record = completeOnboardingRecord(record, LATER);
    expect(record.step).toBe(ONBOARDING_LAST_STEP);
    expect(record.completedSteps).toEqual([...ONBOARDING_STEP_IDS]);
    expect(record.visitedSteps).toEqual([...ONBOARDING_STEP_IDS]);
    expect(record.completedAt).toBe(LATER.toISOString());
    expect(isOnboardingComplete(record)).toBe(true);
    expect(onboardingProgress(record)).toBe(100);

    // Further step changes are ignored after completion.
    expect(withStep(record, 0, LATER)).toBe(record);
    expect(completeCurrentStep(record, LATER)).toBe(record);
  });

  it("migrates legacy v1 completion and partial progress", () => {
    const complete = migrateLegacyOnboarding(
      { setupComplete: true, modes: ["cloud"] },
      NOW,
    );
    expect(complete.completedAt).toBe(NOW.toISOString());
    expect(complete.completedSteps).toEqual([...ONBOARDING_STEP_IDS]);
    expect(complete.modes).toEqual(["cloud"]);
    expect(isOnboardingComplete(complete)).toBe(true);

    const partial = migrateLegacyOnboarding(
      { step: 3, modes: ["local", "byok"], setupComplete: false },
      NOW,
    );
    expect(partial.step).toBe(3);
    expect(partial.completedSteps).toEqual(["welcome", "account", "ai"]);
    expect(partial.visitedSteps).toEqual(["welcome", "account", "ai", "privacy"]);
    expect(partial.completedAt).toBeUndefined();
    expect(isOnboardingComplete(partial)).toBe(false);

    const weird = migrateLegacyOnboarding(
      { step: "not-a-step", modes: "local", setupComplete: false },
      NOW,
    );
    expect(weird.step).toBe(0);
    expect(weird.modes).toEqual([]);
  });

  it("limits mode selection to two canonical paths", () => {
    const record = withModes(createOnboardingRecord(NOW), ["local", "cloud", "byok"], NOW);
    expect(record.modes).toEqual(["cloud", "byok"]);
  });
});
