// ============================================================================
// FILE: shared/types/updater.ts
//
// PURPOSE:
// Shared type definitions for the VEYRA desktop automatic updater.
// These types are used across the main process, preload, and renderer.
// ============================================================================

export type UpdaterFailureKind =
  | "network"
  | "no-compatible-release"
  | "integrity"
  | "signing"
  | "configuration"
  | "check"
  | "download"
  | "install";

export type UpdaterFailureStage = "check" | "download" | "install";

/**
 * Update check response from the main process.
 */
export interface UpdaterCheckResult {
  readonly success: boolean;
  readonly data?: {
    readonly hasUpdate: boolean;
    readonly latestVersion: string;
    readonly currentVersion: string;
    readonly releaseNotes?: string;
    readonly releaseDate?: string;
    readonly downloadUrl?: string;
    readonly sizeBytes?: number;
    readonly sha256?: string;
    /**
     * Minimum version that is still allowed to start new sessions. `undefined`
     * means the release did not declare a minimum and the update is optional.
     */
    readonly minimumSupportedVersion?: string;
    /** True only when the running build is below the published minimum. */
    readonly updateRequired?: boolean;
    /** True when the reported version is already downloaded and ready to install. */
    readonly downloaded?: boolean;
  };
  readonly error?: string;
  /** User-facing failure category for the most recent update operation. */
  readonly failureKind?: UpdaterFailureKind;
  /** Which operation failed so the UI can offer the right recovery action. */
  readonly failureStage?: UpdaterFailureStage;
  /** Redacted support reference correlating the UI with local updater logs. */
  readonly diagnosticId?: string;
}

/**
 * Update download progress event.
 */
export interface UpdaterProgressEvent {
  readonly percent: number;
  readonly bytesDownloaded: number;
  readonly totalBytes: number;
  readonly speedBytesPerSecond: number;
  readonly phase: "downloading" | "verifying" | "installing";
}

/**
 * Update status snapshot.
 */
export interface UpdaterStatus {
  readonly state:
    | "idle"
    | "checking"
    | "available"
    | "downloading"
    | "downloaded"
    | "installing"
    | "installed"
    | "error";
  readonly currentVersion: string;
  readonly latestVersion?: string;
  readonly channel: "stable" | "beta";
  readonly autoCheck: boolean;
  readonly supported?: boolean;
  readonly unsupportedReason?: string;
  readonly lastChecked?: string;
  readonly error?: string;
  readonly progress?: UpdaterProgressEvent;
  /** Failure category for the current error state, when available. */
  readonly failureKind?: UpdaterFailureKind;
  /** Operation that produced the current error, when available. */
  readonly failureStage?: UpdaterFailureStage;
  /** Support reference for the current error; contains no personal data. */
  readonly diagnosticId?: string;
  /** True when a verified update package is downloaded and ready to install. */
  readonly installReady?: boolean;
  /** Published minimum supported version, when the release declares one. */
  readonly minimumSupportedVersion?: string;
  /** True when this installation must update before starting new sessions. */
  readonly updateRequired?: boolean;
}

/**
 * Update channel.
 */
export type UpdateChannel = "stable" | "beta";

/**
 * Updater configuration stored in user preferences.
 */
export type UpdaterActionResult = {
  readonly success: boolean;
  readonly error?: string;
  readonly failureKind?: UpdaterFailureKind;
  readonly failureStage?: UpdaterFailureStage;
  readonly diagnosticId?: string;
};

export interface UpdaterConfig {
  readonly channel: UpdateChannel;
  readonly autoCheck: boolean;
  readonly autoDownload: boolean;
  readonly notifyOnUpdate: boolean;
}
