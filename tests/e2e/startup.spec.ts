import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
const electronBinary = require("electron") as unknown as string;

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const screenshots = path.join(root, "reports", "e2e");

/**
 * Wait for the real workspace window. During startup the splash window exists
 * first (a data: URL); the workspace is the first window that has loaded the
 * packaged renderer from disk.
 */
async function waitForWorkspaceWindow(application: ElectronApplication): Promise<Page> {
  const deadline = Date.now() + 120_000;

  while (Date.now() < deadline) {
    for (const candidate of application.windows()) {
      if (candidate.url().startsWith("file://")) {
        return candidate;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    `Timed out waiting for the workspace window. Open windows: ${
      application.windows().map((window) => window.url()).join(", ") || "none"
    }`,
  );
}

test("desktop app reaches a non-blank workspace without leaving a splash behind", async () => {
  mkdirSync(screenshots, { recursive: true });

  const userData = mkdtempSync(path.join(os.tmpdir(), "veyra-e2e-"));

  const application = await electron.launch({
    args: [root, `--user-data-dir=${userData}`],
    env: {
      ...process.env,
      NODE_ENV: "test",
      ELECTRON_ENABLE_LOGGING: "1",
    },
  });

  try {
    const page = await waitForWorkspaceWindow(application);

    await page.waitForFunction(
      () => Boolean((window as unknown as { veyra?: { app?: { getVersion?: unknown } } }).veyra?.app?.getVersion),
      undefined,
      { timeout: 60_000 },
    );

    // The React application must have mounted: an empty #root is the "blank
    // window" failure mode this test exists to catch.
    await page.waitForFunction(
      () => (document.getElementById("root")?.childElementCount ?? 0) > 0,
      undefined,
      { timeout: 60_000 },
    );

    const version = await page.evaluate(() =>
      (window as unknown as { veyra: { app: { getVersion(): Promise<string> } } }).veyra.app.getVersion(),
    );
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
    expect(version).toBe("0.5.8-beta.2");

    const bodyText = (await page.locator("body").innerText()).trim();
    expect(bodyText.length).toBeGreaterThan(20);

    // The splash is destroyed once the workspace is visible, so exactly one
    // window must remain.
    await expect.poll(() => application.windows().length, { timeout: 30_000 }).toBe(1);

    await page.screenshot({ path: path.join(screenshots, "startup-workspace.png"), fullPage: false });
  } finally {
    await application.close();
  }
});

test("a second launch with the same profile exits without a second workspace", async () => {
  const userData = mkdtempSync(path.join(os.tmpdir(), "veyra-e2e-single-"));

  const application = await electron.launch({
    args: [root, `--user-data-dir=${userData}`],
    env: { ...process.env, NODE_ENV: "test" },
  });

  try {
    const page = await waitForWorkspaceWindow(application);
    await page.waitForFunction(
      () => (document.getElementById("root")?.childElementCount ?? 0) > 0,
      undefined,
      { timeout: 60_000 },
    );

    const second = spawn(electronBinary, [root, `--user-data-dir=${userData}`], {
      env: { ...process.env, NODE_ENV: "test" },
      stdio: "ignore",
      windowsHide: true,
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        second.kill();
        resolve(-1);
      }, 30_000);

      second.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });

    // The second instance must release its lock and quit cleanly; a hung second
    // process would fight the first over the same SQLite file.
    expect(exitCode).toBe(0);

    await expect.poll(() => application.windows().length, { timeout: 15_000 }).toBe(1);
  } finally {
    await application.close();
  }
});
