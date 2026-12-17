import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const state = vi.hoisted(() => ({
  userData: "",
  openPath: vi.fn(async (_path: string) => ""),
}));

vi.mock("electron", () => ({
  app: {
    getVersion: () => "0.5.8-beta.2",
    getPath: (name: string) => (name === "userData" ? state.userData : state.userData),
    isPackaged: true,
    getLocale: () => "en-US",
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
  },
  shell: {
    openPath: state.openPath,
    showItemInFolder: vi.fn(),
  },
}));

import {
  collectDiagnosticsText,
  recordMainProcessError,
  recordStartupFailure,
  recordStartupStage,
  saveDiagnosticsBundle,
  completeStartup,
} from "../../../desktop/services/diagnostics";

describe("diagnostics support bundle", () => {
  let directory: string;
  let userData: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "veyra-diagnostics-"));
    userData = join(directory, "user-data");
    state.userData = userData;
    recordStartupStage("boot", "Starting VEYRA");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("redacts secrets and user paths from stages, errors and the final bundle", async () => {
    recordStartupStage(
      "auth",
      "Browser sign-in callback",
      "callback?code=startup-code-987&state=startup-state-654 Authorization: Bearer startup-bearer-321",
    );
    recordMainProcessError(
      "platform",
      new Error(
        "refresh_token=refresh-secret-111 x-api-key: header-secret-222 cookie: session=cookie-secret-333 C:\\Users\\alice\\AppData\\Roaming\\Veyra\\veyra.db",
      ),
    );
    recordStartupFailure(
      new Error(
        "Sign-in failed with client_secret=client-secret-444 and https://alice:url-secret-555@platform.test/token",
      ),
    );
    completeStartup();

    const bundle = await collectDiagnosticsText({ includeHistory: true });

    for (const secret of [
      "startup-code-987",
      "startup-state-654",
      "startup-bearer-321",
      "refresh-secret-111",
      "header-secret-222",
      "cookie-secret-333",
      "client-secret-444",
      "url-secret-555",
      "alice",
    ]) {
      expect(bundle, secret).not.toContain(secret);
    }
    expect(bundle).toContain("VEYRA diagnostics");
    expect(bundle).toContain("0.5.8-beta.2");
    expect(bundle).toContain("Privacy note");
    expect(bundle).toContain("excludes passwords, API keys, OAuth tokens, authorization headers, documents and interview content");
    expect(bundle).toContain("Secure credential storage: available");

    const persisted = await readdir(join(userData, "diagnostics"));
    for (const file of persisted.filter((name) => name.endsWith(".json"))) {
      const content = await readFile(join(userData, "diagnostics", file), "utf8");
      for (const secret of ["startup-code-987", "startup-state-654", "startup-bearer-321", "refresh-secret-111", "cookie-secret-333", "client-secret-444", "url-secret-555"]) {
        expect(content, `${file} ${secret}`).not.toContain(secret);
      }
    }
  });

  it("writes a local user-initiated bundle without credential material", async () => {
    recordMainProcessError("oauth", "id_token=id-token-value-999 state=oauth-state-value-888");
    const target = join(directory, "support-bundle.txt");

    await saveDiagnosticsBundle(target);

    const saved = await readFile(target, "utf8");
    expect(saved).toContain("VEYRA diagnostics");
    expect(saved).not.toContain("id-token-value-999");
    expect(saved).not.toContain("oauth-state-value-888");
  });
});
