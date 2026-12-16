// scripts/verify-packaged-windows.mjs
//
// Verify a packaged Windows build (win-unpacked/VEYRA.exe) separately from the
// development E2E suite. It launches the real executable with an isolated
// --user-data-dir and --remote-debugging-port, attaches over CDP, and checks:
//
//   1. the packaged window reaches the real React workspace (non-blank #root),
//   2. the preload bridge reports the packaged version,
//   3. the diagnostics IPC answers from inside the packaged app,
//   4. a second launch of the same executable exits cleanly without replacing
//      the first window (single-instance lock).
//
// Usage:
//   node scripts/verify-packaged-windows.mjs --exe=<path to VEYRA.exe> [--out=reports/e2e]

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { chromium } from "playwright";

function argument(name, fallback) {
  const prefix = `--${name}=`;
  const match = process.argv.find((value) => value.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const exe = argument("exe");
if (!exe) {
  console.error("Usage: node scripts/verify-packaged-windows.mjs --exe=<path to VEYRA.exe> [--out=reports/e2e]");
  process.exit(2);
}

const outputDirectory = path.resolve(argument("out", "reports/e2e"));
mkdirSync(outputDirectory, { recursive: true });

const userData = mkdtempSync(path.join(os.tmpdir(), "veyra-packaged-"));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForJson(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError ?? "no response"}`);
}

function launch(port) {
  return spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    env: { ...process.env, ELECTRON_ENABLE_LOGGING: "1" },
    stdio: "ignore",
    windowsHide: true,
  });
}

function waitForExit(child, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve(null);
    }, timeoutMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

const port = await freePort();
const application = launch(port);
let browser;

try {
  const startedAt = Date.now();
  await waitForJson(`http://127.0.0.1:${port}/json/version`, 60_000);

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);

  const findWorkspacePage = async () => {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const pages = browser.contexts().flatMap((context) => context.pages());
      for (const page of pages) {
        const url = page.url();
        if (!url.startsWith("file://")) continue;
        const mounted = await page
          .evaluate(
            () =>
              Boolean(
                window.veyra?.app?.getVersion &&
                  window.veyra?.diagnostics?.getReport &&
                  (document.getElementById("root")?.childElementCount ?? 0) > 0 &&
                  // The root element is mounted before React renders the
                  // workspace; require real visible content so the screenshot
                  // and diagnostics read happen after startup settles.
                  document.body.innerText.trim().length > 80,
              ),
          )
          .catch(() => false);
        if (mounted) return page;
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const pages = browser.contexts().flatMap((context) => context.pages());
    throw new Error(
      `Timed out waiting for the packaged workspace window. Pages: ${
        pages.map((page) => page.url()).join(", ") || "none"
      }`,
    );
  };

  const page = await findWorkspacePage();
  // ready-to-show completes the startup timeline; wait until diagnostics
  // reports that startup finished before asserting on it.
  await page
    .waitForFunction(
      async () => (await window.veyra.diagnostics.getReport()).outcome === "ready",
      undefined,
      { timeout: 30_000, polling: 250 },
    )
    .catch(() => undefined);
  const readyMs = Date.now() - startedAt;

  const summary = await page.evaluate(async () => {
    const version = await window.veyra.app.getVersion();
    const report = await window.veyra.diagnostics.getReport();
    return {
      version,
      title: document.title,
      bodyLength: document.body.innerText.trim().length,
      rootChildren: document.getElementById("root")?.childElementCount ?? 0,
      diagnosticsOutcome: report.outcome,
      diagnosticsHasStartup: report.text.includes("Startup"),
      diagnosticsRedactsTokens: !/Bearer\s+[A-Za-z0-9._-]{20,}/.test(report.text),
    };
  });

  await page.screenshot({ path: path.join(outputDirectory, "packaged-workspace.png") });

  // Launch a second packaged instance against the same profile. It must acquire
  // no lock, hand focus to the first instance, and exit with code 0 on its own.
  const second = launch(await freePort());
  const secondExitCode = await waitForExit(second, 30_000);
  const pagesAfterSecondLaunch = browser
    .contexts()
    .flatMap((context) => context.pages())
    .filter((candidate) => candidate.url().startsWith("file://")).length;

  const result = {
    executable: exe,
    readyMs,
    secondExitCode,
    workspaceWindowsAfterSecondLaunch: pagesAfterSecondLaunch,
    ...summary,
  };

  console.log(JSON.stringify(result, null, 2));

  const ok =
    /^\d+\.\d+\.\d+/.test(summary.version) &&
    summary.version === "0.5.8-beta.2" &&
    summary.rootChildren > 0 &&
    summary.bodyLength > 20 &&
    summary.diagnosticsOutcome === "ready" &&
    summary.diagnosticsHasStartup &&
    summary.diagnosticsRedactsTokens &&
    secondExitCode === 0 &&
    pagesAfterSecondLaunch === 1;

  if (!ok) {
    console.error("Packaged verification failed.");
    process.exitCode = 1;
  }
} finally {
  await browser?.close().catch(() => undefined);
  application.kill();
}
