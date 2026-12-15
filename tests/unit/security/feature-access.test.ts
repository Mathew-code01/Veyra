import { describe, expect, it } from "vitest";

import {
  assertFeatureAccess,
  evaluateFeatureAccess,
} from "../../../desktop/security/feature-access";

const READY = {
  onboarded: true,
  initialized: true,
  activeProfileId: "profile-1",
};

describe("main-process feature access", () => {
  it("allows practice and live sessions only when setup, services and profile are ready", () => {
    for (const feature of ["practice.start", "live.start"] as const) {
      expect(evaluateFeatureAccess(feature, READY)).toEqual({ allowed: true });
      expect(() => assertFeatureAccess(feature, READY)).not.toThrow();
    }
  });

  it("fails closed before onboarding completes", () => {
    for (const feature of ["practice.start", "live.start"] as const) {
      const decision = evaluateFeatureAccess(feature, { ...READY, onboarded: false });
      expect(decision.allowed).toBe(false);
      expect(decision.code).toBe("SETUP_REQUIRED");
      expect(decision.message).toMatch(/Finish VEYRA setup/i);
      expect(() => assertFeatureAccess(feature, { ...READY, onboarded: false })).toThrow(
        /Finish VEYRA setup/i,
      );
    }
  });

  it("denies while local services are still starting", () => {
    const decision = evaluateFeatureAccess("practice.start", { ...READY, initialized: false });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("SERVICES_UNAVAILABLE");
  });

  it("denies when no local workspace profile is active", () => {
    for (const feature of ["practice.start", "live.start"] as const) {
      const decision = evaluateFeatureAccess(feature, { ...READY, activeProfileId: undefined });
      expect(decision.allowed).toBe(false);
      expect(decision.code).toBe("PROFILE_REQUIRED");
      expect(decision.message).toMatch(/profile/i);
    }
  });
});
