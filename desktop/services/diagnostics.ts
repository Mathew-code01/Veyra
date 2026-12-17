// desktop/services/diagnostics.ts
//
// Local-only diagnostics. This module never collects documents, interview
// content, API keys, OAuth tokens or authorization headers. Every value is
// passed through redaction before it is written or shown.

import { app, safeStorage } from "electron";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";

import {
  describeStartupFailure,
  redactSensitiveText,
  StartupTimeline,
  type StartupSnapshot,
  type StartupStageId,
} from "../main/startupState";
import { getDiagnosticsDirectory } from "../main/diagnosticsPaths";

export { getDiagnosticsDirectory };

const HISTORY_LIMIT = 5;

interface RecordedError {
  readonly at: string;
  readonly scope: string;
  readonly message: string;
}

const timeline = new StartupTimeline();
const recentErrors: RecordedError[] = [];
const startupStageListeners = new Set<StartupStageListener>();
let databaseOpened = false;
let databaseHealth: "unknown" | "ok" | "error" = "unknown";

export type StartupStageListener = (stage: StartupStageId, label: string, detail?: string) => void;

/**
 * Subscribe to startup stage transitions. The splash window uses this so the
 * visible progress always matches the work actually in progress.
 */
export function onStartupStage(listener: StartupStageListener): () => void {
  startupStageListeners.add(listener);
  return () => {
    startupStageListeners.delete(listener);
  };
}

export function recordStartupStage(stage: StartupStageId, label: string, detail?: string): void {
  timeline.mark(stage, label, detail);
  console.info(`[VEYRA startup] ${label}${detail ? ` — ${redactSensitiveText(detail)}` : ""}`);

  for (const listener of startupStageListeners) {
    try {
      listener(stage, label, detail);
    } catch (error) {
      console.warn("[VEYRA startup] A startup stage listener failed.", error);
    }
  }
}

export function recordStartupFailure(error: unknown): StartupSnapshot {
  timeline.fail(error);
  recordMainProcessError("startup", error);
  const snapshot = timeline.snapshot();
  persistStartupSnapshot(snapshot);
  return snapshot;
}

export function completeStartup(): StartupSnapshot {
  timeline.complete();
  const snapshot = timeline.snapshot();
  persistStartupSnapshot(snapshot);
  console.info(`[VEYRA startup] Workspace ready in ${snapshot.durationMs} ms.`);
  return snapshot;
}

export function recordMainProcessError(scope: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  recentErrors.push({
    at: new Date().toISOString(),
    scope,
    message: redactSensitiveText(message),
  });
  if (recentErrors.length > 10) recentErrors.shift();
}

export function markDatabaseOpened(): void {
  databaseOpened = true;
  databaseHealth = "unknown";
}

/**
 * Called once the singleton database has been closed. Diagnostics must never
 * reopen a database that shutdown already closed: `getDatabase()` creates a new
 * file when none exists, which would resurrect state during exit.
 */
export function markDatabaseClosed(): void {
  databaseOpened = false;
  databaseHealth = "unknown";
}

export function getStartupSnapshot(): StartupSnapshot {
  return timeline.snapshot();
}

export function getStartupSnapshotPath(): string {
  return join(getDiagnosticsDirectory(), "startup-last.json");
}

export function persistStartupSnapshot(snapshot = timeline.snapshot()): void {
  try {
    const directory = getDiagnosticsDirectory();
    mkdirSync(directory, { recursive: true });
    const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;
    const latest = getStartupSnapshotPath();
    const temporary = `${latest}.tmp`;
    writeFileSync(temporary, serialized, "utf8");
    renameSync(temporary, latest);
    writeFileSync(join(directory, `startup-${Date.now()}.json`), serialized, "utf8");
    trimHistory(directory);
  } catch (error) {
    console.warn("[VEYRA diagnostics] Could not persist startup diagnostics.", error);
  }
}

function trimHistory(directory: string): void {
  try {
    const files = readdirSync(directory)
      .filter((file) => /^startup-\d+\.json$/.test(file))
      .sort();
    for (const file of files.slice(0, Math.max(0, files.length - HISTORY_LIMIT))) {
      try {
        // These files are VEYRA-generated startup records and contain no user
        // content (paths and secrets are redacted). The database, credentials,
        // documents and onboarding state are never touched by retention.
        rmSync(join(directory, file), { force: true });
      } catch {
        /* retention is best-effort */
      }
    }
  } catch {
    /* retention is best-effort */
  }
}

function readStartupHistory(): StartupSnapshot[] {
  const directory = getDiagnosticsDirectory();
  if (!existsSync(directory)) return [];
  const snapshots: StartupSnapshot[] = [];
  const files = readdirSync(directory)
    .filter((file) => /^startup-\d+\.json$/.test(file))
    .sort()
    .reverse()
    .slice(0, HISTORY_LIMIT);
  for (const file of files) {
    try {
      const raw = readFileSync(join(directory, file), "utf8").trim();
      if (!raw) continue;
      snapshots.push(JSON.parse(raw) as StartupSnapshot);
    } catch {
      /* corrupt diagnostic files are ignored, never treated as app state */
    }
  }
  return snapshots;
}

function databaseSummary(): string[] {
  const databasePath = join(app.getPath("userData"), "veyra.db");
  const lines = [`Database file: ${existsSync(databasePath) ? "present" : "not created yet"}`];
  if (existsSync(databasePath)) {
    try {
      lines.push(`Database size: ${statSync(databasePath).size} bytes`);
    } catch {
      lines.push("Database size: unavailable");
    }
  }
  lines.push(`Database initialized: ${databaseOpened ? "yes" : "no"}`);
  return lines;
}

/**
 * Run a live health check. The database module is imported lazily so the rest of
 * diagnostics (and the renderer crash handler) never load native SQLite code
 * unless a database was actually opened in this session.
 */
async function databaseHealthSummary(lines: string[]): Promise<void> {
  if (!databaseOpened || databaseHealth !== "unknown") {
    lines.push(`Database health: ${databaseHealth}`);
    return;
  }

  try {
    const { getDatabase } = await import("../../database/client");
    databaseHealth = getDatabase().healthCheck() ? "ok" : "error";
    if (databaseHealth === "error") lines.push("Database health check: returned an unhealthy result");
  } catch (error) {
    databaseHealth = "error";
    lines.push(`Database health check: failed (${redactSensitiveText(error instanceof Error ? error.message : String(error))})`);
  }

  lines.push(`Database health: ${databaseHealth}`);
}

function secureStorageSummary(): string {
  try {
    return safeStorage.isEncryptionAvailable() ? "available" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export interface DiagnosticsTextOptions {
  readonly includeHistory?: boolean;
}

/**
 * Build the human-readable support bundle. Safe to show in the UI before the
 * user decides to save or share it.
 */
export async function collectDiagnosticsText(options: DiagnosticsTextOptions = {}): Promise<string> {
  const snapshot = timeline.snapshot();
  const serviceLines = databaseSummary();
  await databaseHealthSummary(serviceLines);
  const lines = [
    "VEYRA diagnostics",
    "=================",
    `Generated: ${new Date().toISOString()}`,
    `Application: VEYRA ${app.getVersion()}`,
    `Packaged build: ${app.isPackaged ? "yes" : "no"}`,
    `Electron: ${process.versions.electron ?? "unknown"}`,
    `Chromium: ${process.versions.chrome ?? "unknown"}`,
    `Node: ${process.versions.node ?? "unknown"}`,
    `Operating system: ${os.type()} ${os.release()} (${process.arch})`,
    `Locale: ${app.getLocale()}`,
    `Application data: ${redactSensitiveText(app.getPath("userData"))}`,
    "",
    "Startup",
    "-------",
    `Outcome: ${snapshot.outcome}`,
    `Duration: ${snapshot.durationMs} ms`,
    ...snapshot.marks.map((mark) => `  ${String(mark.atMs).padStart(6)} ms  ${mark.label}${mark.detail ? ` — ${mark.detail}` : ""}`),
    ...(snapshot.failure
      ? [
          `Failure category: ${snapshot.failure.category}`,
          `Failure: ${snapshot.failure.message}`,
        ]
      : []),
    "",
    "Local services",
    "--------------",
    ...serviceLines,
    `Secure credential storage: ${secureStorageSummary()}`,
    "",
    "Recent main-process errors",
    "--------------------------",
    ...(recentErrors.length > 0
      ? recentErrors.map((error) => `[${error.at}] ${error.scope}: ${error.message}`)
      : ["None recorded in this session."]),
  ];

  if (options.includeHistory) {
    const history = readStartupHistory().filter((entry) => entry.startedAt !== snapshot.startedAt);
    lines.push("", "Recent startup history", "---------------------");
    if (history.length === 0) {
      lines.push("No earlier startup records.");
    } else {
      for (const entry of history) {
        lines.push(`${entry.startedAt} — ${entry.outcome} in ${entry.durationMs} ms${entry.failure ? ` (${entry.failure.category})` : ""}`);
      }
    }
  }

  lines.push(
    "",
    "Privacy note",
    "------------",
    "This bundle excludes passwords, API keys, OAuth tokens, authorization headers, documents and interview content.",
  );

  return redactSensitiveText(lines.join("\n"));
}

export function getStartupFailureCopy(error: unknown) {
  return describeStartupFailure(error);
}

export async function saveDiagnosticsBundle(targetPath: string): Promise<void> {
  writeFileSync(targetPath, await collectDiagnosticsText({ includeHistory: true }), "utf8");
}
