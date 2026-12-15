// ============================================================================
// FILE: client/src/app/accessPolicy.ts
//
// PURPOSE:
// Pure route/feature access matrix for the desktop renderer.
//
// The matrix is intentionally local-first: an account is never required to
// open local features such as practice, documents, or settings. Guards only
// require prerequisites that a feature genuinely needs to work, and every
// denial carries a friendly message plus a route that resolves it.
// ============================================================================

export type RouteFeature =
  | "workspace"
  | "practice"
  | "live"
  | "documents"
  | "profile"
  | "assessments"
  | "settings"
  | "account";

export interface AccessFacts {
  readonly onboarded: boolean;
  readonly initialized: boolean;
  readonly activeProfileId?: string;
  readonly secureStorageAvailable: boolean;
  readonly updateRequired: boolean;
  readonly authenticated: boolean;
  readonly configuredProviders: number;
  readonly executionMode?: string;
}

export type AccessDenialCode =
  | "ONBOARDING_REQUIRED"
  | "SERVICES_STARTING"
  | "PROFILE_REQUIRED"
  | "UPDATE_REQUIRED";

export interface AccessResolution {
  readonly label: string;
  readonly to: string;
}

export interface AccessDecision {
  readonly allowed: boolean;
  readonly code?: AccessDenialCode;
  readonly title?: string;
  readonly message?: string;
  readonly resolution?: AccessResolution;
}

const ALLOWED: AccessDecision = Object.freeze({ allowed: true });

const SETUP_REQUIRED: AccessDecision = Object.freeze({
  allowed: false,
  code: "ONBOARDING_REQUIRED",
  title: "Finish setting up VEYRA",
  message:
    "This part of the workspace opens after first-time setup. Your progress is saved, so you can pick up where you left off.",
  resolution: { label: "Continue setup", to: "/" },
});

const SERVICES_STARTING: AccessDecision = Object.freeze({
  allowed: false,
  code: "SERVICES_STARTING",
  title: "VEYRA is still starting",
  message:
    "Local services are not ready yet. Wait a moment and try again — nothing was changed or lost.",
  resolution: { label: "Try again", to: "." },
});

const PROFILE_REQUIRED: AccessDecision = Object.freeze({
  allowed: false,
  code: "PROFILE_REQUIRED",
  title: "Choose a workspace profile",
  message:
    "This feature keeps data per local workspace profile. Select or create a profile in your workspace settings, then come back.",
  resolution: { label: "Open settings", to: "/settings" },
});

const UPDATE_REQUIRED: AccessDecision = Object.freeze({
  allowed: false,
  code: "UPDATE_REQUIRED",
  title: "Update VEYRA to continue",
  message:
    "This version is below the minimum supported release for starting new sessions. Install the required update from Settings, then try again.",
  resolution: { label: "Open updates", to: "/settings?section=updates" },
});

/** Features that never depend on setup state remain reachable. */
export function evaluateRouteAccess(
  feature: RouteFeature,
  facts: AccessFacts,
): AccessDecision {
  if (feature === "settings" || feature === "account") return ALLOWED;

  if (!facts.onboarded) return SETUP_REQUIRED;
  if (!facts.initialized) return SERVICES_STARTING;

  if (feature === "workspace") return ALLOWED;

  if (!facts.activeProfileId) return PROFILE_REQUIRED;

  if ((feature === "practice" || feature === "live") && facts.updateRequired) {
    return UPDATE_REQUIRED;
  }

  return ALLOWED;
}
