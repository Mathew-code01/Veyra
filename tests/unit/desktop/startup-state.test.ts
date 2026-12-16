import { describe, expect, it } from "vitest";

import {
  categorizeStartupFailure,
  describeStartupFailure,
  redactSensitiveText,
  StartupTimeline,
} from "../../../desktop/main/startupState";
import {
  buildStageUpdateScript,
  buildStartupMarkup,
  escapeHtml,
  INITIAL_STARTUP_STATE,
  progressForStage,
  progressPercent,
} from "../../../desktop/main/startupMarkup";

describe("startup failure copy", () => {
  it("redacts credentials and user paths from technical text", () => {
    const input = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature",
      "api_key=super-secret-value",
      'password: "hunter2"',
      "sk-abcdef0123456789abcdef",
      "C:\\Users\\matthew\\AppData\\Roaming\\Veyra\\veyra.db",
    ].join("\n");

    const output = redactSensitiveText(input);

    expect(output).not.toContain("super-secret-value");
    expect(output).not.toContain("hunter2");
    expect(output).not.toContain("sk-abcdef0123456789abcdef");
    expect(output).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(output).not.toContain("matthew");
    expect(output).toContain("[redacted]");
    expect(output).toContain("C:\\Users\\<user>");
  });

  it("redacts OAuth callback codes, auth headers, API keys and private keys", () => {
    const input = [
      "GET https://api.example.test/oauth/callback?code=oauth-code-123&state=state-secret-456&scope=read",
      "x-api-key: header-key-789",
      "Cookie: session=cookie-secret-abc; theme=dark",
      "Set-Cookie: refresh=set-cookie-secret-def; Path=/; HttpOnly",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "AIzaSyA1234567890abcdefghijklmnopqrstuv",
      "AKIAIOSFODNN7EXAMPLE",
      "https://user:url-password@example.test/path",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAtestkeymaterial\n-----END RSA PRIVATE KEY-----",
      "client_secret=client-secret-xyz",
    ].join("\n");

    const output = redactSensitiveText(input);

    for (const secret of [
      "oauth-code-123",
      "state-secret-456",
      "header-key-789",
      "cookie-secret-abc",
      "set-cookie-secret-def",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "AIzaSyA1234567890abcdefghijklmnopqrstuv",
      "AKIAIOSFODNN7EXAMPLE",
      "url-password",
      "MIIEowIBAAKCAQEAtestkeymaterial",
      "client-secret-xyz",
    ]) {
      expect(output, secret).not.toContain(secret);
    }
    expect(output).toContain("scope=read");
    expect(output).toContain("http");
    expect(output).toContain("[redacted-private-key]");
  });

  it("caps extremely long technical text", () => {
    const output = redactSensitiveText("x".repeat(5000));
    expect(output.length).toBeLessThanOrEqual(1801);
  });

  it("categorizes failures from their messages", () => {
    expect(categorizeStartupFailure(new Error("Migration 0004 failed"))).toBe("migration");
    expect(categorizeStartupFailure(new Error("SQLITE_CANTOPEN: database is locked"))).toBe("database");
    expect(categorizeStartupFailure(new Error("safeStorage is unavailable"))).toBe("secure-storage");
    expect(categorizeStartupFailure(new Error("ERR_FILE_NOT_FOUND client/dist/index.html"))).toBe("renderer");
    expect(categorizeStartupFailure(new Error("ENOENT: missing config"))).toBe("configuration");
    expect(categorizeStartupFailure(new Error("something odd"))).toBe("unknown");
  });

  it("promises no automatic deletion and offers a concrete recovery step", () => {
    for (const error of [
      new Error("migration failed"),
      new Error("database is corrupt"),
      new Error("safeStorage unavailable"),
      new Error("renderer missing"),
      new Error("unknown thing"),
    ]) {
      const copy = describeStartupFailure(error);

      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.dataImpact).toMatch(/database|credential|data/i);
      expect(copy.dataImpact.toLowerCase()).not.toContain("was deleted");
      expect(copy.recovery).toMatch(/restart|reinstall|close|export/i);
      // Never present the failure as a successful start.
      expect(copy.message.toLowerCase()).toMatch(/could not|couldn't|stopped|did not|not available/);
    }
  });
});

describe("StartupTimeline", () => {
  it("records ordered, redacted stage timings and reports ready", () => {
    const timeline = new StartupTimeline();

    timeline.mark("boot", "Starting VEYRA");
    timeline.mark("database", "Opening workspace", "C:\\Users\\someone\\Veyra");
    timeline.complete();

    const snapshot = timeline.snapshot();

    expect(snapshot.outcome).toBe("ready");
    expect(snapshot.marks.map((mark) => mark.stage)).toEqual(["boot", "database"]);
    expect(snapshot.marks[1].detail).toContain("C:\\Users\\<user>");
    expect(snapshot.durationMs).toBeGreaterThanOrEqual(0);
    expect(snapshot.completedAt).toBeDefined();
  });

  it("reports a failed startup with a redacted technical stack", () => {
    const timeline = new StartupTimeline();
    const error = new Error("api_key=abcdef123456 migration blew up");
    error.stack = `Error: api_key=abcdef123456\n    at migrate (C:\\Users\\matthew\\app.ts:1:1)`;

    const failure = timeline.fail(error);
    const snapshot = timeline.snapshot();

    expect(snapshot.outcome).toBe("failed");
    expect(failure.category).toBe("migration");
    expect(failure.technicalDetails).not.toContain("abcdef123456");
    expect(failure.technicalDetails).not.toContain("matthew");
    expect(snapshot.failure).toEqual(failure);
  });

  it("is still running until completed", () => {
    expect(new StartupTimeline().snapshot().outcome).toBe("running");
  });
});

describe("startup splash markup", () => {
  it("maps stages to increasing progress", () => {
    expect(progressForStage("boot")).toBeLessThan(progressForStage("database"));
    expect(progressForStage("database")).toBeLessThan(progressForStage("services"));
    expect(progressForStage("services")).toBeLessThan(progressForStage("renderer"));
    expect(progressForStage("ready")).toBe(1);
  });

  it("clamps progress percentages", () => {
    expect(progressPercent(-0.4)).toBe(0);
    expect(progressPercent(0.556)).toBe(56);
    expect(progressPercent(4)).toBe(100);
    expect(progressPercent(Number.NaN)).toBe(0);
  });

  it("escapes labels so stage text cannot inject markup", () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
    );

    const markup = buildStartupMarkup({
      stage: "database",
      label: "<script>alert(1)</script>",
      progress: 0.2,
    });

    expect(markup).not.toContain("<script>alert(1)</script>");
    expect(markup).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("renders branding, an accessible progress bar and a restrictive CSP", () => {
    const markup = buildStartupMarkup(INITIAL_STARTUP_STATE);

    expect(markup).toContain("VEYRA");
    expect(markup).toContain("Private interview preparation");
    expect(markup).toContain('role="status"');
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain("default-src 'none'");
    // No remote asset can be requested while starting.
    expect(markup).not.toContain("http://");
    expect(markup).not.toContain("https://");
  });

  it("contains no inline script, which the splash CSP would block", () => {
    const markup = buildStartupMarkup(INITIAL_STARTUP_STATE);

    // A regression here is silent in production: Chromium blocks the script,
    // the splash still paints, and progress simply never moves.
    expect(markup).not.toMatch(/<script/i);
    expect(markup).not.toContain("__veyraSetStage");
  });

  it("builds a stage update script that cannot inject markup", () => {
    const script = buildStageUpdateScript({
      stage: "database",
      label: '</script><script>alert(1)</script>',
      detail: "Opening your local workspace",
      progress: 0.2,
    });

    // JSON-encoded payload, so a closing tag inside the label stays inert.
    expect(script).not.toContain("</script><script>");
    expect(script).toContain('"progress":20');
    expect(script).toContain("Opening your local workspace");
    // Values are assigned through textContent, never innerHTML.
    expect(script).not.toContain("innerHTML");
  });
});
