export type BackendCompatibilityState =
  | "compatible"
  | "update-required"
  | "unavailable"
  | "unknown";

export interface BackendCompatibility {
  readonly state: BackendCompatibilityState;
  readonly apiVersion?: string;
  readonly platformVersion?: string;
  readonly minimumSupportedDesktopVersion?: string;
  readonly recommendedDesktopVersion?: string;
  readonly requiredClientCapabilities?: readonly string[];
  readonly featureFlags?: Readonly<Record<string, boolean>>;
  readonly checkedAt: string;
  readonly message: string;
}
