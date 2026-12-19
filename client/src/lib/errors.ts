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
 * Electron wraps errors thrown from ipcMain.handle in a prefix like
 * `Error invoking remote method 'platform:sign-in': Error: ...`. Strip that
 * transport noise before matching user-facing copy so the real Platform
 * message is classified instead of shown raw.
 */
function unwrapIpcErrorMessage(message: string): string {
  return message
    .replace(
      /^(?:Error:\s*)?Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,
      "",
    )
    .trim();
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
  const message = unwrapIpcErrorMessage(raw);
  if (!message) return fallback;

  if (/failed to fetch|fetch failed|networkerror|network request failed|load failed|econnrefused|enotfound|etimedout/i.test(message)) {
    return "VEYRA could not reach the service. Check your internet connection, then try again. Local features keep working offline.";
  }
  if (/platform request failed \(5\d\d\)|service unavailable|bad gateway|gateway timeout/i.test(message)) {
    return "VEYRA Platform is temporarily unavailable. Try again in a moment. Local features keep working offline.";
  }
  if (/aborterror|aborted|timed out|timeout/i.test(message)) {
    return "That took too long to respond. Try again — if it keeps happening, check your connection.";
  }
  if (/navigator\.mediaDevices is not available|media devices? (?:is|are) unavailable|microphone capture is unavailable/i.test(message)) {
    return "Microphone capture is not available in this build of VEYRA Desktop. Use typed questions, or check microphone permissions and capture support with your administrator.";
  }
  if (/not available in this (build|environment)|bridge.*unavailable|desktop app only/i.test(message)) {
    return "This action needs VEYRA Desktop and the local bridge. Reopen the desktop app and try again.";
  }
  if (/ipc sender|untrusted renderer|sender.*destroyed/i.test(message)) {
    return "VEYRA could not verify this request. Restart the app and try again.";
  }
  if (/email[_ ]?not[_ ]?confirmed|confirm your email|email address before signing in/i.test(message)) {
    return "Confirm your email address before signing in. Check your inbox for the confirmation link.";
  }
  if (/invalid email or password|invalid credentials|invalid login credentials|user not found|email not found/i.test(message)) {
    return "The email or password you entered is incorrect. Check them and try again.";
  }
  if (/user already registered|already registered|already exists/i.test(message)) {
    return "An account with this email already exists. Sign in instead, or reset your password if needed.";
  }
  if (/too many requests|rate limit|429/i.test(message)) {
    return "Too many attempts. Wait a moment and try again.";
  }
  if (/os-backed secure storage is unavailable|secure storage is unavailable/i.test(message)) {
    return "Your system credential storage is unavailable, so sign-in is disabled to protect your account. Unlock or repair system keyring/keychain access, then restart VEYRA.";
  }
  if (/unauthorized|session expired|401|403|device revoked|not authorized/i.test(message)) {
    return "Your VEYRA session is no longer active. Sign in again from the Account page, then retry.";
  }
  // Never surface an unmapped raw IPC/server error in the UI: it can contain
  // implementation details. Callers pass an action-specific fallback and the
  // redacted technical details remain available behind explicit disclosure.
  return fallback;
}

export function isDesktopAvailable(): boolean {
  return typeof window !== "undefined" && Boolean((window as { veyra?: unknown }).veyra);
}
