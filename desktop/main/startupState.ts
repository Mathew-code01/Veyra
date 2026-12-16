// desktop/main/startupState.ts
//
// Pure startup instrumentation and failure copy. Kept free of Electron imports
// so it can be unit tested without launching the desktop runtime.

export type StartupStageId =
  | "boot"
  | "database"
  | "profile"
  | "security"
  | "models"
  | "services"
  | "renderer"
  | "ready";

export type StartupFailureCategory =
  | "database"
  | "migration"
  | "secure-storage"
  | "renderer"
  | "configuration"
  | "unknown";

export interface StartupMark {
  readonly stage: StartupStageId;
  readonly label: string;
  readonly detail?: string;
  readonly atMs: number;
}

export interface StartupFailure {
  readonly category: StartupFailureCategory;
  readonly message: string;
  readonly technicalDetails: string;
  readonly recordedAtMs: number;
}

export interface StartupSnapshot {
  readonly startedAt: string;
  readonly completedAt?: string;
  readonly durationMs: number;
  readonly outcome: "running" | "ready" | "failed";
  readonly marks: readonly StartupMark[];
  readonly failure?: StartupFailure;
}

export interface StartupFailureCopy {
  readonly title: string;
  readonly message: string;
  readonly dataImpact: string;
  readonly recovery: string;
}

const MAX_TECHNICAL_LENGTH = 1800;

/**
 * Remove credentials and user-identifying paths from text that may be shown to
 * users or written to a support bundle. This is deliberately conservative: it
 * prefers over-redaction to leaking a secret.
 */
export function redactSensitiveText(input: string): string {
  let output = input;
  const patterns: Array<[RegExp, string]> = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi, "[redacted-private-key]"],
    [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
    [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, "[redacted-token]"],
    [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[redacted-token]"],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[redacted-token]"],
    [/sk-[A-Za-z0-9_-]{10,}/g, "[redacted-api-key]"],
    [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[redacted-api-key]"],
    [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted-api-key]"],
    [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[redacted-token]"],
    [/\/\/[^/\s:@]+:[^/\s@]+@/g, "//[redacted]@"],
    [/([?&](?:code|state|token|access_token|refresh_token|id_token|assertion|session)=)[^&\s#]+/gi, "$1[redacted]"],
    [/((?:x-api-key|x-auth-token|proxy-authorization|cookie|set-cookie|authorization)\s*:\s*)[^\r\n]+/gi, "$1[redacted]"],
    [/\b((?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|state))\s*[:=]\s*["']?[^\s"',}&]+/gi, "$1=[redacted]"],
    [/(authorization)\s*[:=]\s*["']?[^\s"',}]+/gi, "$1=[redacted]"],
    [/C:\\Users\\[^\\\s]+/gi, "C:\\Users\\<user>"],
    [/\/Users\/[^/\s]+/g, "/Users/<user>"],
    [/\/home\/[^/\s]+/g, "/home/<user>"],
  ];
  for (const [pattern, replacement] of patterns) {
    output = output.replace(pattern, replacement);
  }
  return output.length > MAX_TECHNICAL_LENGTH ? `${output.slice(0, MAX_TECHNICAL_LENGTH)}…` : output;
}

export function categorizeStartupFailure(error: unknown): StartupFailureCategory {
  const message = error instanceof Error ? error.message : String(error);
  if (/migration/i.test(message)) return "migration";
  if (/sqlite|database|better-sqlite|database is locked|not a database/i.test(message)) return "database";
  if (/safeStorage|secure storage|encryption|credential vault/i.test(message)) return "secure-storage";
  if (/client[\\/]dist|renderer|preload|index\.html|ERR_FILE_NOT_FOUND/i.test(message)) return "renderer";
  if (/ENOENT|not configured|invalid config|configuration/i.test(message)) return "configuration";
  return "unknown";
}

export function describeStartupFailure(error: unknown): StartupFailureCopy {
  const category = categorizeStartupFailure(error);
  switch (category) {
    case "database":
      return {
        title: "VEYRA couldn't open your saved workspace",
        message:
          "Your local VEYRA database could not be opened. This can happen if another copy of VEYRA is still running, if the disk is full, or if the database file needs attention.",
        dataImpact:
          "VEYRA did not automatically delete, overwrite or reset your database. No recovery step has modified your saved data.",
        recovery:
          "Close any older VEYRA windows, make sure there is free disk space, then restart VEYRA. If it still fails, open the diagnostics folder and keep the database file for support.",
      };
    case "migration":
      return {
        title: "VEYRA couldn't finish updating your workspace",
        message:
          "A database update did not complete. VEYRA stopped before opening the workspace so it would not run against a partially updated database.",
        dataImpact:
          "The failed migration is rolled back inside a transaction. VEYRA did not automatically delete your database or credentials.",
        recovery:
          "Restart VEYRA. If the same update fails again, open the diagnostics folder and share the support bundle so the migration can be reviewed safely.",
      };
    case "secure-storage":
      return {
        title: "VEYRA couldn't use secure storage",
        message:
          "VEYRA could not access the operating system's protected credential storage, which is required to protect saved sessions and provider keys.",
        dataImpact:
          "Existing encrypted credentials were not overwritten or deleted. VEYRA will not fall back to storing secrets in plain text.",
        recovery:
          "Make sure you are signed in to the same Windows user account, close other copies of VEYRA, then restart. If this continues, export diagnostics from a working session or contact support.",
      };
    case "renderer":
      return {
        title: "VEYRA's interface could not be loaded",
        message:
          "The desktop window started, but the application interface could not be loaded from this installation.",
        dataImpact:
          "Your saved workspace, database and credentials were not changed. The installation files may be incomplete.",
        recovery:
          "Retry once. If the window stays empty, reinstall VEYRA from the official release page without deleting your application data.",
      };
    case "configuration":
      return {
        title: "VEYRA couldn't load its configuration",
        message:
          "A required local file or configuration value is missing or invalid, so VEYRA stopped before opening a partial workspace.",
        dataImpact:
          "No automatic deletion was attempted. Your database and secure credentials were left in place.",
        recovery:
          "Restart VEYRA. If the problem continues, reinstall the current build from the official release page and keep the diagnostics bundle.",
      };
    default:
      return {
        title: "VEYRA couldn't start",
        message:
          "VEYRA stopped during startup before the workspace was ready. The application did not continue with a partially initialized state.",
        dataImpact:
          "VEYRA did not automatically delete your database, credentials or documents. No recovery step has modified them.",
        recovery:
          "Restart VEYRA. If the problem continues, export a diagnostics bundle and contact support with the technical details.",
      };
  }
}

export class StartupTimeline {
  private readonly startedAt = Date.now();
  private readonly marks: StartupMark[] = [];
  private completedAt: number | null = null;
  private failure: StartupFailure | null = null;

  public mark(stage: StartupStageId, label: string, detail?: string): void {
    this.marks.push({
      stage,
      label,
      ...(detail ? { detail: redactSensitiveText(detail) } : {}),
      atMs: Date.now() - this.startedAt,
    });
  }

  public fail(error: unknown): StartupFailure {
    const category = categorizeStartupFailure(error);
    const message = error instanceof Error ? error.message : String(error);
    this.failure = {
      category,
      message: redactSensitiveText(message),
      technicalDetails: redactSensitiveText(error instanceof Error ? error.stack ?? message : message),
      recordedAtMs: Date.now() - this.startedAt,
    };
    return this.failure;
  }

  public complete(): void {
    if (this.completedAt === null) this.completedAt = Date.now();
  }

  public get currentFailure(): StartupFailure | null {
    return this.failure;
  }

  public get elapsedMs(): number {
    return (this.completedAt ?? Date.now()) - this.startedAt;
  }

  public snapshot(): StartupSnapshot {
    return {
      startedAt: new Date(this.startedAt).toISOString(),
      ...(this.completedAt !== null ? { completedAt: new Date(this.completedAt).toISOString() } : {}),
      durationMs: this.elapsedMs,
      outcome: this.failure ? "failed" : this.completedAt !== null ? "ready" : "running",
      marks: [...this.marks],
      ...(this.failure ? { failure: this.failure } : {}),
    };
  }
}
