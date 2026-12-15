import { describe, expect, it } from "vitest";

import {
  evaluateRouteAccess,
  type AccessFacts,
  type RouteFeature,
} from "../../../client/src/app/accessPolicy";

const BASE: AccessFacts = {
  onboarded: true,
  initialized: true,
  activeProfileId: "profile-1",
  secureStorageAvailable: true,
  updateRequired: false,
  authenticated: false,
  configuredProviders: 0,
};

const PROTECTED: readonly RouteFeature[] = [
  "workspace",
  "practice",
  "live",
  "documents",
  "profile",
  "assessments",
];

describe("evaluateRouteAccess", () => {
  it("blocks every protected route before onboarding completes", () => {
    for (const feature of PROTECTED) {
      const decision = evaluateRouteAccess(feature, { ...BASE, onboarded: false });
      expect(decision.allowed).toBe(false);
      expect(decision.code).toBe("ONBOARDING_REQUIRED");
      expect(decision.resolution?.to).toBe("/");
    }
  });

  it("allows essential settings and account pages even before onboarding", () => {
    const facts = { ...BASE, onboarded: false, initialized: false };
    expect(evaluateRouteAccess("settings", facts).allowed).toBe(true);
    expect(evaluateRouteAccess("account", facts).allowed).toBe(true);
  });

  it("reports starting local services instead of bouncing to a blank page", () => {
    const decision = evaluateRouteAccess("workspace", { ...BASE, initialized: false });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("SERVICES_STARTING");
  });

  it("allows workspace/overview without an account (local-first)", () => {
    expect(evaluateRouteAccess("workspace", { ...BASE, authenticated: false }).allowed).toBe(true);
  });

  it("requires an active profile for profile-scoped features", () => {
    for (const feature of ["practice", "live", "documents", "profile", "assessments"] as const) {
      const decision = evaluateRouteAccess(feature, { ...BASE, activeProfileId: undefined });
      expect(decision.allowed).toBe(false);
      expect(decision.code).toBe("PROFILE_REQUIRED");
      expect(decision.resolution?.to).toBe("/settings");
    }
  });

  it("allows local-only signed-out users into practice, documents and profile", () => {
    const localOnly: AccessFacts = {
      ...BASE,
      authenticated: false,
      configuredProviders: 0,
      executionMode: "local-only",
    };
    for (const feature of PROTECTED) {
      expect(evaluateRouteAccess(feature, localOnly).allowed).toBe(true);
    }
  });

  it("requires an update only for starting new practice/live sessions", () => {
    const outdated: AccessFacts = { ...BASE, updateRequired: true };
    for (const feature of ["practice", "live"] as const) {
      const decision = evaluateRouteAccess(feature, outdated);
      expect(decision.allowed).toBe(false);
      expect(decision.code).toBe("UPDATE_REQUIRED");
      expect(decision.resolution?.to).toBe("/settings?section=updates");
    }
    for (const feature of ["workspace", "profile", "documents", "assessments"] as const) {
      expect(evaluateRouteAccess(feature, outdated).allowed).toBe(true);
    }
  });

  it("does not require cloud authentication for any route feature", () => {
    // Cloud entitlement is enforced at execution time by the main process and
    // Platform, not by blocking local navigation.
    for (const authenticated of [true, false]) {
      for (const feature of PROTECTED) {
        const decision = evaluateRouteAccess(feature, {
          ...BASE,
          authenticated,
          configuredProviders: authenticated ? 2 : 0,
        });
        expect(decision.allowed).toBe(true);
      }
    }
  });
});
