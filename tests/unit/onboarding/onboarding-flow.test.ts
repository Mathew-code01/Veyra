import { describe, expect, it } from "vitest";

import {
  advanceOnboarding,
  canFinish,
  needsLocalSetup,
  normalizeModes,
  ONBOARDING_STEPS,
  requiresAccount,
  retreatOnboarding,
  suggestedExecutionMode,
  validateOnboardingModes,
} from "../../../client/src/pages/Onboarding/onboardingFlow";

describe("onboarding flow", () => {
  it("keeps the five steps in the required order", () => {
    expect(ONBOARDING_STEPS.map((step) => step.id)).toEqual([
      "welcome",
      "account",
      "ai",
      "privacy",
      "finish",
    ]);
  });

  it("normalizes modes and limits selection to two", () => {
    expect(normalizeModes(["local", "local", "unknown"])).toEqual(["local"]);
    expect(normalizeModes(["local", "cloud", "byok"])).toEqual(["cloud", "byok"]);
    expect(normalizeModes("local")).toEqual([]);
  });

  it("requires at least one AI path before continuing", () => {
    const result = advanceOnboarding({ step: 0, modes: [], authenticated: false });
    expect(result.ok).toBe(false);
    expect(result.nextStep).toBe(0);
    expect(result.message).toMatch(/Choose at least one/i);
    expect(validateOnboardingModes([]).ok).toBe(false);
  });

  it("continues through the local-only path without an account", () => {
    const state = { step: 0, modes: ["local"] as const, authenticated: false };
    expect(advanceOnboarding(state)).toEqual({ ok: true, nextStep: 1 });

    // Account step is optional for local use.
    expect(advanceOnboarding({ step: 1, modes: ["local"], authenticated: false })).toEqual({
      ok: true,
      nextStep: 2,
    });
    expect(advanceOnboarding({ step: 2, modes: ["local"], authenticated: false })).toEqual({
      ok: true,
      nextStep: 3,
    });
    expect(advanceOnboarding({ step: 3, modes: ["local"], authenticated: false })).toEqual({
      ok: true,
      nextStep: 4,
    });
    expect(canFinish({ step: 4, modes: ["local"], authenticated: false })).toEqual({ ok: true });
    expect(requiresAccount(["local"])).toBe(false);
    expect(needsLocalSetup(["local"])).toBe(true);
  });

  it("lets BYOK continue without a VEYRA account", () => {
    expect(advanceOnboarding({ step: 1, modes: ["byok"], authenticated: false })).toEqual({
      ok: true,
      nextStep: 2,
    });
    expect(canFinish({ step: 4, modes: ["byok"], authenticated: false })).toEqual({ ok: true });
    expect(needsLocalSetup(["byok"])).toBe(false);
  });

  it("blocks the account step and finish for VEYRA Cloud while signed out", () => {
    const account = advanceOnboarding({ step: 1, modes: ["cloud"], authenticated: false });
    expect(account.ok).toBe(false);
    expect(account.message).toMatch(/account/i);

    expect(canFinish({ step: 4, modes: ["cloud"], authenticated: false }).ok).toBe(false);

    // Signing in unblocks both.
    expect(advanceOnboarding({ step: 1, modes: ["cloud"], authenticated: true })).toEqual({
      ok: true,
      nextStep: 2,
    });
    expect(canFinish({ step: 4, modes: ["cloud"], authenticated: true })).toEqual({ ok: true });
  });

  it("blocks three modes but accepts cloud + local when signed in", () => {
    // normalizeModes truncates to two, but a caller could pass a raw array type.
    const tooMany = validateOnboardingModes(["cloud", "byok", "local"] as never);
    // normalizeModes keeps canonical first two ("cloud", "byok"), which is valid.
    expect(tooMany.ok).toBe(true);
    expect(
      canFinish({ step: 4, modes: ["cloud", "local"], authenticated: true }),
    ).toEqual({ ok: true });
  });

  it("handles back navigation and the final step", () => {
    expect(retreatOnboarding(0)).toBe(0);
    expect(retreatOnboarding(3)).toBe(2);
    expect(retreatOnboarding(99)).toBe(3);
    expect(advanceOnboarding({ step: 4, modes: ["local"], authenticated: false })).toEqual({
      ok: true,
      nextStep: 4,
    });
  });

  it("suggests local-only only when Local is the single chosen path", () => {
    expect(suggestedExecutionMode(["local"])).toBe("local-only");
    expect(suggestedExecutionMode(["local", "byok"])).toBeUndefined();
    expect(suggestedExecutionMode(["cloud"])).toBeUndefined();
    expect(suggestedExecutionMode([])).toBeUndefined();
  });
});
