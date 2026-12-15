// ============================================================================
// FILE: desktop/security/feature-access.ts
//
// PURPOSE:
// Main-process authorization for features that must not be started before the
// local workspace is ready. The renderer has its own route matrix; this module
// is the boundary that still applies if a renderer bypasses the UI, is
// compromised, or sends IPC directly.
//
// Fails closed: missing setup or a missing active profile denies the action.
// ============================================================================

export type ProtectedFeature = "practice.start" | "live.start";

export interface FeatureAccessContext {
  readonly onboarded: boolean;
  readonly initialized: boolean;
  readonly activeProfileId?: string;
}

export type FeatureAccessCode =
  | "SETUP_REQUIRED"
  | "SERVICES_UNAVAILABLE"
  | "PROFILE_REQUIRED";

export interface FeatureAccessDecision {
  readonly allowed: boolean;
  readonly code?: FeatureAccessCode;
  readonly message?: string;
}

export function evaluateFeatureAccess(
  feature: ProtectedFeature,
  context: FeatureAccessContext,
): FeatureAccessDecision {
  if (!context.initialized) {
    return {
      allowed: false,
      code: "SERVICES_UNAVAILABLE",
      message: "VEYRA is still starting its local services. Try again in a moment.",
    };
  }

  if (!context.onboarded) {
    return {
      allowed: false,
      code: "SETUP_REQUIRED",
      message: "Finish VEYRA setup before starting a practice or live session.",
    };
  }

  if (!context.activeProfileId) {
    return {
      allowed: false,
      code: "PROFILE_REQUIRED",
      message:
        feature === "live.start"
          ? "Choose a local workspace profile before starting a live session."
          : "Choose a local workspace profile before starting practice.",
    };
  }

  return { allowed: true };
}

export function assertFeatureAccess(
  feature: ProtectedFeature,
  context: FeatureAccessContext,
): void {
  const decision = evaluateFeatureAccess(feature, context);
  if (!decision.allowed) {
    throw new Error(decision.message ?? "This feature is not available yet.");
  }
}
