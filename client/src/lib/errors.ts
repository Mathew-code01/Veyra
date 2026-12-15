// ============================================================================
// FILE: client/src/lib/errors.ts
//
// PURPOSE:
// Turn unknown failures into short, non-technical copy while keeping raw
// details available behind an explicit disclosure. Credentials and home-folder
// paths are redacted before anything is displayed.
// ============================================================================

const REDACTIONS: ReadonlyArray<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  [/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted-key]"],
  [/\b(api[_-]?key|token|secret|password|authorization)\b\s*[:=]\s*["']?[^\s"',;]+/gi, "$1: [redacted]"],
  [/[A-Za-z]:\\Users\\[^\\\s]+/gi, "%USERPROFILE%"],
  [/\/Users\/[^/\s]+/g, "~"],
  [/\/home\/[^/\s]+/g, "~"],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "[redacted-token]"],
];

export function redactSensitive(input: string): string {
  let result = input;
  for (const [pattern, replacement] of REDACTIONS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/**
 * Extract a concise technical detail string from any thrown value.
 * The result is always redacted and length-limited.
 */
export function technicalDetails(cause: unknown): string | undefined {
  if (cause === undefined || cause === null) return undefined;
  let text: string;
  if (cause instanceof Error) {
    text = cause.stack || `${cause.name}: ${cause.message}`;
  } else if (typeof cause === "string") {
    text = cause;
  } else {
    try {
      text = JSON.stringify(cause);
    } catch {
      text = String(cause);
    }
  }
  const redacted = redactSensitive(text).trim();
  if (!redacted) return undefined;
  return redacted.length > 1800 ? `${redacted.slice(0, 1800)}…` : redacted;
}

/**
 * Friendly message for the user. Network failures, unavailable desktop bridge
 * errors and empty failures are mapped to copy that explains what to do next.
 */
export function friendlyErrorMessage(cause: unknown, fallback: string): string {
  const raw =
    cause instanceof Error
      ? cause.message
      : typeof cause === "string"
        ? cause
        : "";
  const message = raw.trim();
  if (!message) return fallback;

  if (/failed to fetch|networkerror|network request failed|load failed|econnrefused|enotfound|etimedout/i.test(message)) {
    return "VEYRA could not reach the service. Check your internet connection, then try again. Local features keep working offline.";
  }
  if (/aborterror|aborted|timed out|timeout/i.test(message)) {
    return "That took too long to respond. Try again — if it keeps happening, check your connection.";
  }
  if (/not available in this (build|environment)|bridge.*unavailable|desktop app only/i.test(message)) {
    return "This action needs VEYRA Desktop and the local bridge. Reopen the desktop app and try again.";
  }
  if (/ipc sender|untrusted renderer|sender.*destroyed/i.test(message)) {
    return "VEYRA could not verify this request. Restart the app and try again.";
  }
  if (/unauthorized|session expired|401|403|device revoked|not authorized/i.test(message)) {
    return "Your VEYRA session is no longer active. Sign in again from the Account page, then retry.";
  }
  return redactSensitive(message).slice(0, 320);
}

export function isDesktopAvailable(): boolean {
  return typeof window !== "undefined" && Boolean((window as { veyra?: unknown }).veyra);
}
