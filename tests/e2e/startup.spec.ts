import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { buildStageUpdateScript, buildStartupMarkup } from "../../desktop/main/startupMarkup";

const require = createRequire(import.meta.url);
const electronBinary = require("electron") as unknown as string;

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const screenshots = path.join(root, "reports", "e2e");

/**
 * Wait for the real workspace window. During startup the splash window exists
 * first (a data: URL); the workspace is the first window that has loaded the
 * packaged renderer from disk.
 */
async function waitForWorkspaceWindow(
  application: ElectronApplication,
  onSplash?: (splash: Page) => Promise<void>,
): Promise<Page> {
  const deadline = Date.now() + 120_000;
  let splashSeen = false;

  while (Date.now() < deadline) {
    for (const candidate of application.windows()) {
      if (candidate.url().startsWith("file://")) {
        return candidate;
      }

      if (onSplash && !splashSeen && candidate.url().startsWith("data:text/html")) {
        splashSeen = true;
        // The splash exists for the whole service-initialization window, so
        // there is no race: capture it while startup is still in progress.
        await onSplash(candidate);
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
    const page = await waitForWorkspaceWindow(application, async (splash) => {
      // Evidence capture only: fast machines can finish startup and destroy
      // the splash between discovery and the screenshot IPC. That must not
      // fail the workspace assertions below.
      await splash
        .screenshot({ path: path.join(screenshots, "startup-splash.png"), timeout: 2_000 })
        .catch(() => undefined);
    });

    await page.waitForFunction(
      () => Boolean((window as unknown as { veyra?: { app?: { getVersion?: unknown } } }).veyra?.app?.getVersion),
      undefined,
      { timeout: 60_000 },
    );

    // The React application must have mounted: an empty #root is the "blank
    // window" failure mode this test exists to catch.
    await page.waitForFunction(
      () =>
        (document.getElementById("root")?.childElementCount ?? 0) > 0 &&
        document.body.innerText.trim().length > 20,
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

/**
 * Regression guard for a defect found in a manual run: the splash CSP is
 * `default-src 'none'`, so an inline <script> in the splash document was
 * silently blocked. The splash still painted, but progress froze at its
 * initial value. The stage update now runs through executeJavaScript, which is
 * not subject to the page CSP, and this test proves it under the real policy.
 */
test("splash stage updates are applied under the splash content security policy", async () => {
  const userData = mkdtempSync(path.join(os.tmpdir(), "veyra-e2e-splash-"));

  const application = await electron.launch({
    args: [root, `--user-data-dir=${userData}`],
    env: { ...process.env, NODE_ENV: "test" },
  });

  try {
    const initialMarkup = buildStartupMarkup({
      stage: "boot",
      label: "Starting VEYRA",
      progress: 0.05,
    });
    const updateScript = buildStageUpdateScript({
      stage: "database",
      label: "Opening your local workspace",
      progress: 0.2,
    });

    const result = await application.evaluate(async ({ BrowserWindow }, payload) => {
      const window = new BrowserWindow({
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });

      const cspViolations: string[] = [];
      // Electron exposes both a legacy positional signature and a details
      // object; handle either without depending on the typings overload.
      const onConsole = (...args: unknown[]) => {
        const [first, , legacyMessage] = args;
        const text =
          typeof legacyMessage === "string"
            ? legacyMessage
            : ((first as { message?: string } | undefined)?.message ?? "");
        if (/Content Security Policy/i.test(text)) cspViolations.push(text);
      };
      (
        window.webContents as unknown as { on(event: string, listener: (...args: unknown[]) => void): void }
      ).on("console-message", onConsole);

      try {
        await window.loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(payload.initialMarkup)}`,
        );

        await window.webContents.executeJavaScript(payload.updateScript, true);

        return {
          state: await window.webContents.executeJavaScript(
            `({
              stage: document.getElementById("stage").textContent,
              percent: document.getElementById("percent").textContent,
              width: document.getElementById("bar").style.width,
              aria: document.getElementById("track").getAttribute("aria-valuenow"),
            })`,
            true,
          ),
          cspViolations,
        };
      } finally {
        window.destroy();
      }
    }, { initialMarkup, updateScript });

    expect(result.state.stage).toBe("Opening your local workspace");
    expect(result.state.percent).toBe("20%");
    expect(result.state.width).toBe("20%");
    expect(result.state.aria).toBe("20");
    expect(result.cspViolations).toEqual([]);
  } finally {
    await application.close();
  }
});

test("quitting while startup is still initializing exits within the shutdown grace period", async () => {
  const userData = mkdtempSync(path.join(os.tmpdir(), "veyra-e2e-quit-"));

  const application = await electron.launch({
    args: [root, `--user-data-dir=${userData}`],
    env: { ...process.env, NODE_ENV: "test" },
  });

  // Close immediately: startup may still be inside service initialization.
  // The main process must never create a window after quit has begun or hang
  // waiting for shutdown; the 8s grace period bounds process exit.
  let timer: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([
    application.close().then(() => "closed" as const),
    new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), 30_000);
    }),
  ]);
  if (timer) clearTimeout(timer);

  if (outcome === "timeout") {
    application.process().kill();
  }

  expect(outcome).toBe("closed");
});
