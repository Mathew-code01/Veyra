import { describe, expect, it } from "vitest";

import {
  friendlyErrorMessage,
  redactSensitive,
  technicalDetails,
} from "../../../client/src/lib/errors";

describe("error presentation", () => {
  it("redacts bearer tokens, API keys, JWTs and local user paths", () => {
    const raw =
      "Authorization: Bearer abc.def.ghi api_key=sk-supersecret1234567890 " +
      "C:\\Users\\matthew\\AppData\\Roaming\\VEYRA\\state.json eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijkl";
    const redacted = redactSensitive(raw);

    expect(redacted).not.toContain("abc.def.ghi");
    expect(redacted).not.toContain("sk-supersecret1234567890");
    expect(redacted).not.toContain("matthew");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).toContain("[redacted]");
    expect(redacted).toContain("%USERPROFILE%");
  });

  it("maps expired sessions and network failures to helpful copy", () => {
    expect(friendlyErrorMessage(new Error("Authentication failed: invalid_grant 401"), "fallback")).toMatch(
      /session is no longer active/i,
    );
    expect(friendlyErrorMessage(new Error("Failed to fetch"), "fallback")).toMatch(
      /could not reach the service/i,
    );
    expect(friendlyErrorMessage(new Error("AbortError: aborted"), "fallback")).toMatch(
      /took too long/i,
    );
    expect(
      friendlyErrorMessage(new Error("IPC sender is untrusted"), "fallback"),
    ).toMatch(/verify this request/i);
  });

  it("unwraps Electron IPC errors and maps auth failures to friendly copy", () => {
    const invalidCredentials = friendlyErrorMessage(
      new Error(
        "Error invoking remote method 'platform:sign-in': Error: Invalid email or password.",
      ),
      "fallback",
    );
    expect(invalidCredentials).toMatch(/email or password you entered is incorrect/i);
    expect(invalidCredentials).not.toContain("Error invoking remote method");

    expect(
      friendlyErrorMessage(
        "Error invoking remote method 'platform:sign-in': Error: Please confirm your email address before signing in.",
        "fallback",
      ),
    ).toMatch(/confirm your email address/i);

    expect(
      friendlyErrorMessage(
        new Error(
          "Error invoking remote method 'platform:sign-in': Error: Too many requests",
        ),
        "fallback",
      ),
    ).toMatch(/too many attempts/i);

    expect(
      friendlyErrorMessage(
        new Error(
          "Error invoking remote method 'platform:sign-in': Error: OS-backed secure storage is unavailable; sign-in is disabled to protect your session.",
        ),
        "fallback",
      ),
    ).toMatch(/credential storage is unavailable/i);

    expect(
      friendlyErrorMessage(
        new Error(
          "Error invoking remote method 'platform:sign-in': Error: An account with this email already exists",
        ),
        "fallback",
      ),
    ).toMatch(/account with this email already exists/i);

    expect(
      friendlyErrorMessage(
        new Error("Audio capture failed: navigator.mediaDevices is not available in this environment."),
        "fallback",
      ),
    ).toMatch(/microphone capture is not available/i);
  });

  it("falls back for empty or unknown values", () => {
    expect(friendlyErrorMessage(undefined, "Try again.")).toBe("Try again.");
    expect(friendlyErrorMessage("", "Try again.")).toBe("Try again.");
    expect(friendlyErrorMessage(new Error("Provider configuration missing"), "fallback")).toBe(
      "fallback",
    );
    expect(
      friendlyErrorMessage(
        new Error('Error invoking remote method \'platform:sign-in\': Error: relation "auth.users" does not exist at pg.ts:42'),
        "Sign in did not complete. Try again.",
      ),
    ).toBe("Sign in did not complete. Try again.");
  });

  it("maps Electron main-process fetch failures to offline copy", () => {
    expect(
      friendlyErrorMessage(
        new Error("Error invoking remote method 'platform:sign-in': TypeError: fetch failed"),
        "fallback",
      ),
    ).toMatch(/could not reach the service/i);
    expect(
      friendlyErrorMessage(
        new Error("Error invoking remote method 'platform:sign-in': Error: Platform request failed (503)."),
        "fallback",
      ),
    ).toMatch(/temporarily unavailable/i);
    expect(
      friendlyErrorMessage(
        new Error("Error invoking remote method 'platform:sign-in': Error: Email not confirmed"),
        "fallback",
      ),
    ).toMatch(/confirm your email address/i);
  });

  it("redacts credentials from technical details and limits their length", () => {
    const details = technicalDetails(
      new Error(`Request failed with token=secret-token-value at C:\\Users\\alice\\app\\file.ts`),
    );
    expect(details).toContain("[redacted]");
    expect(details).not.toContain("secret-token-value");
    expect(details).not.toContain("alice");
    expect(technicalDetails(undefined)).toBeUndefined();

    const long = technicalDetails("x".repeat(5000));
    expect(long?.length).toBeLessThanOrEqual(1801);
  });
});
