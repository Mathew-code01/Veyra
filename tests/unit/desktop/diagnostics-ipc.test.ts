import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";

const mocks = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    getVersion: () => "0.5.8-beta.2",
    getPath: (name: string) => `C:\\data\\${name}`,
  },
  dialog: { showSaveDialog: mocks.showSaveDialog },
  shell: {},
}));

vi.mock("../../../desktop/services/diagnostics", () => ({
  collectDiagnosticsText: vi.fn(async () => "VEYRA diagnostics\nOutcome: ready"),
  getStartupSnapshot: vi.fn(() => ({
    startedAt: "2026-01-01T00:00:00.000Z",
    outcome: "ready",
  })),
  saveDiagnosticsBundle: vi.fn(async () => undefined),
}));

vi.mock("../../../desktop/main/diagnosticsPaths", () => ({
  ensureDiagnosticsDirectory: vi.fn(() => "C:\\data\\diagnostics"),
  openDiagnosticsFolder: vi.fn(async () => true),
}));

vi.mock("../../../desktop/main/windowManager", () => ({
  getMainWindow: () => null,
}));

import { registerDiagnosticsIpc } from "../../../desktop/ipc/diagnostics.ipc";
import { openDiagnosticsFolder } from "../../../desktop/main/diagnosticsPaths";
import {
  collectDiagnosticsText,
  saveDiagnosticsBundle,
} from "../../../desktop/services/diagnostics";
import { IPC_CHANNELS } from "../../../shared/constants/events";

type Handler = (event: unknown) => Promise<unknown>;

function makeIpcMain(): { ipcMain: IpcMain; handlers: Map<string, Handler>; removed: string[] } {
  const handlers = new Map<string, Handler>();
  const removed: string[] = [];
  const ipcMain = {
    handle: vi.fn((channel: string, handler: Handler) => {
      handlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => {
      removed.push(channel);
    }),
  } as unknown as IpcMain;

  return { ipcMain, handlers, removed };
}

function makeEvent() {
  return { sender: { isDestroyed: () => false } };
}

describe("diagnostics IPC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: "C:\\out\\veyra-diagnostics.txt" });
  });

  it("returns a redacted report with startup outcome and version", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    registerDiagnosticsIpc(ipcMain, { isTrustedSender: () => true });

    const report = (await handlers.get(IPC_CHANNELS.DIAGNOSTICS_GET_REPORT)?.(makeEvent())) as {
      text: string;
      directory: string;
      version: string;
      outcome: string;
    };

    expect(report.text).toContain("VEYRA diagnostics");
    expect(report.directory).toBe("C:\\data\\diagnostics");
    expect(report.version).toBe("0.5.8-beta.2");
    expect(report.outcome).toBe("ready");
  });

  it("rejects an untrusted renderer before reading any diagnostics", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    registerDiagnosticsIpc(ipcMain, { isTrustedSender: () => false });

    await expect(
      handlers.get(IPC_CHANNELS.DIAGNOSTICS_GET_REPORT)?.(makeEvent()),
    ).rejects.toThrow(/untrusted renderer/i);

    expect(collectDiagnosticsText).not.toHaveBeenCalled();
  });

  it("does not write a bundle when the save dialog is cancelled", async () => {
    mocks.showSaveDialog.mockResolvedValue({ canceled: true, filePath: undefined });

    const { ipcMain, handlers } = makeIpcMain();
    registerDiagnosticsIpc(ipcMain, { isTrustedSender: () => true });

    const result = await handlers.get(IPC_CHANNELS.DIAGNOSTICS_SAVE_BUNDLE)?.(makeEvent());

    expect(result).toEqual({ saved: false });
    expect(saveDiagnosticsBundle).not.toHaveBeenCalled();
  });

  it("writes the bundle to the chosen path", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    registerDiagnosticsIpc(ipcMain, { isTrustedSender: () => true });

    const result = await handlers.get(IPC_CHANNELS.DIAGNOSTICS_SAVE_BUNDLE)?.(makeEvent());

    expect(result).toEqual({ saved: true, path: "C:\\out\\veyra-diagnostics.txt" });
    expect(saveDiagnosticsBundle).toHaveBeenCalledWith("C:\\out\\veyra-diagnostics.txt");
  });

  it("opens the diagnostics folder through the shared helper", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    registerDiagnosticsIpc(ipcMain, { isTrustedSender: () => true });

    const result = await handlers.get(IPC_CHANNELS.DIAGNOSTICS_OPEN_FOLDER)?.(makeEvent());

    expect(result).toEqual({ opened: true });
    expect(openDiagnosticsFolder).toHaveBeenCalledTimes(1);
  });

  it("removes every handler it registered", () => {
    const { ipcMain, removed } = makeIpcMain();
    const cleanup = registerDiagnosticsIpc(ipcMain, { isTrustedSender: () => true });

    cleanup();

    expect(removed).toEqual([
      IPC_CHANNELS.DIAGNOSTICS_GET_REPORT,
      IPC_CHANNELS.DIAGNOSTICS_SAVE_BUNDLE,
      IPC_CHANNELS.DIAGNOSTICS_OPEN_FOLDER,
    ]);
  });
});
