// desktop/main/diagnosticsPaths.ts
//
// Lightweight diagnostics paths shared by the startup failure dialog, the
// renderer recovery dialog and the diagnostics IPC. Kept separate from
// `services/diagnostics.ts` so window code does not pull the database layer in
// just to open a folder.

import { app, shell } from "electron";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export function getDiagnosticsDirectory(): string {
  return join(app.getPath("userData"), "diagnostics");
}

export function ensureDiagnosticsDirectory(): string {
  const directory = getDiagnosticsDirectory();
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
  return directory;
}

/** Open the diagnostics folder in the OS file manager. */
export async function openDiagnosticsFolder(): Promise<boolean> {
  const directory = ensureDiagnosticsDirectory();
  const error = await shell.openPath(directory);

  if (!error) return true;

  // `openPath` reports failure as a message rather than throwing. Reveal the
  // folder in the file manager as a fallback so the user still reaches it.
  shell.showItemInFolder(join(directory, "startup-last.json"));
  return false;
}
