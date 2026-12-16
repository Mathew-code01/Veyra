// desktop/ipc/diagnostics.ipc.ts
//
// Renderer-facing diagnostics. Everything here is local-only: reports are
// composed from redacted startup records, database health and environment
// facts. No document text, interview content, credentials or tokens are read.

import { app, dialog, ipcMain, type IpcMain, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";

import { IPC_CHANNELS } from "../../shared/constants/events";

import {
  collectDiagnosticsText,
  getStartupSnapshot,
  saveDiagnosticsBundle,
} from "../services/diagnostics";
import { ensureDiagnosticsDirectory, getDiagnosticsDirectory, openDiagnosticsFolder } from "../main/diagnosticsPaths";
import { getMainWindow } from "../main/windowManager";

export interface DiagnosticsReport {
  readonly text: string;
  readonly directory: string;
  readonly version: string;
  readonly startedAt: string;
  readonly outcome: "running" | "ready" | "failed";
}

export interface DiagnosticsSaveResult {
  readonly saved: boolean;
  readonly path?: string;
}

export interface DiagnosticsIpcOptions {
  /**
   * Sender validation override. Production uses the main window's webContents;
   * tests inject their own predicate.
   */
  readonly isTrustedSender?: (event: IpcMainInvokeEvent) => boolean;
}

function defaultTrustedSender(event: IpcMainInvokeEvent): boolean {
  if (event.sender.isDestroyed()) return false;

  const window = getMainWindow();
  if (!window || window.isDestroyed()) return false;

  return event.sender === window.webContents;
}

function assertTrustedSender(event: IpcMainInvokeEvent, isTrusted: (event: IpcMainInvokeEvent) => boolean): void {
  if (!isTrusted(event)) {
    throw new Error("Diagnostics request rejected for an untrusted renderer.");
  }
}

function ensureReportDirectory(): string {
  return ensureDiagnosticsDirectory();
}

function timestampForFile(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

export function registerDiagnosticsIpc(
  ipc: IpcMain,
  options: DiagnosticsIpcOptions = {},
): () => void {
  const isTrusted = options.isTrustedSender ?? defaultTrustedSender;

  ipc.handle(IPC_CHANNELS.DIAGNOSTICS_GET_REPORT, async (event): Promise<DiagnosticsReport> => {
    assertTrustedSender(event, isTrusted);

    const snapshot = getStartupSnapshot();

    return {
      text: await collectDiagnosticsText({ includeHistory: true }),
      directory: ensureReportDirectory(),
      version: app.getVersion(),
      startedAt: snapshot.startedAt,
      outcome: snapshot.outcome,
    };
  });

  ipc.handle(IPC_CHANNELS.DIAGNOSTICS_SAVE_BUNDLE, async (event): Promise<DiagnosticsSaveResult> => {
    assertTrustedSender(event, isTrusted);

    const parent = getMainWindow();
    const defaultPath = join(
      app.getPath("documents"),
      `veyra-diagnostics-${timestampForFile()}.txt`,
    );

    const options: Electron.SaveDialogOptions = {
      title: "Save VEYRA diagnostics",
      defaultPath,
      filters: [{ name: "Text", extensions: ["txt"] }],
      properties: ["createDirectory"],
    };

    const result =
      parent && !parent.isDestroyed()
        ? await dialog.showSaveDialog(parent, options)
        : await dialog.showSaveDialog(options);

    if (result.canceled || !result.filePath) {
      return { saved: false };
    }

    await saveDiagnosticsBundle(result.filePath);
    return { saved: true, path: result.filePath };
  });

  ipc.handle(IPC_CHANNELS.DIAGNOSTICS_OPEN_FOLDER, async (event): Promise<{ opened: boolean }> => {
    assertTrustedSender(event, isTrusted);

    const opened = await openDiagnosticsFolder();
    return { opened };
  });

  return () => {
    ipc.removeHandler(IPC_CHANNELS.DIAGNOSTICS_GET_REPORT);
    ipc.removeHandler(IPC_CHANNELS.DIAGNOSTICS_SAVE_BUNDLE);
    ipc.removeHandler(IPC_CHANNELS.DIAGNOSTICS_OPEN_FOLDER);
  };
}
