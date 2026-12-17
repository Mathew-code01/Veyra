// ============================================================================
// FILE: desktop/ipc/capture.ipc.ts
//
// PURPOSE:
// Secure screen/window capture IPC for vision context.
//
// MAIN PROCESS ONLY.
//
// SECURITY:
// - Capture is user-initiated per request (no continuous capture without
//   explicit start per session/use).
// - Raw frames/screenshots stay in main process memory; renderer receives
//   only metadata and opaque capture IDs.
// - desktopCapturer access is restricted to this handler boundary.
// - Capture sessions are scoped and disposable.
// ============================================================================

import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { desktopCapturer, systemPreferences } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";

export interface CaptureSourceInfo {
  readonly id: string;
  readonly name: string;
  readonly type: "screen" | "window";
  readonly thumbnailDataUrl?: string;
}

export type ScreenPermissionState = "granted" | "denied" | "prompt" | "unknown";

export interface RegisterCaptureIpcOptions {
  readonly ipcMain: IpcMain;
  /** Test seam for the operating system's screen-capture permission state. */
  readonly getScreenAccessStatus?: () => string | undefined;
}

interface CaptureSession {
  readonly id: string;
  readonly sourceId: string;
  readonly startedAt: string;
  active: boolean;
  lastFrameAt?: string;
}

const MAX_CAPTURE_SESSIONS = 32;
const MAX_SOURCE_ID_LENGTH = 256;
const SOURCE_ID_PATTERN = /^(screen|window):\S+$/;

function assertValidIpcSender(event: IpcMainInvokeEvent): void {
  if (event.sender.isDestroyed()) {
    throw new Error("Veyra IPC request rejected: sender is no longer available.");
  }
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function mapScreenPermission(raw: string | undefined): ScreenPermissionState {
  switch (raw) {
    case "granted":
      return "granted";
    case "denied":
    case "restricted":
      return "denied";
    case "not-determined":
      return "prompt";
    default:
      return "unknown";
  }
}

function isValidSourceId(sourceId: string): boolean {
  if (sourceId.length === 0 || sourceId.length > MAX_SOURCE_ID_LENGTH) return false;
  for (const character of sourceId) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return SOURCE_ID_PATTERN.test(sourceId);
}

export function registerCaptureIpc(options: RegisterCaptureIpcOptions): () => void {
  const { ipcMain } = options;
  const sessions = new Map<string, CaptureSession>();

  const readScreenPermission = (): ScreenPermissionState => {
    try {
      const raw = options.getScreenAccessStatus
        ? options.getScreenAccessStatus()
        : systemPreferences?.getMediaAccessStatus?.("screen");
      return mapScreenPermission(raw);
    } catch {
      return "unknown";
    }
  };

  const listSourcesHandler = async (
    event: IpcMainInvokeEvent,
  ) => {
    try {
      assertValidIpcSender(event);
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });

      const data: readonly CaptureSourceInfo[] = sources
        .filter((s) => isValidSourceId(s.id))
        .map((s) => ({
          id: s.id,
          name: s.name,
          type: s.id.startsWith("screen:") ? "screen" : "window",
        }));

      return { success: true, data: { sources: data } };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to list capture sources."),
      };
    }
  };

  const permissionStatusHandler = async (event: IpcMainInvokeEvent) => {
    try {
      assertValidIpcSender(event);
      return {
        success: true,
        data: { permission: { screen: readScreenPermission() } },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to check capture permission."),
      };
    }
  };

  /**
   * User-initiated permission request. Enumerating sources is what causes
   * macOS/Windows to show the operating system's screen-recording prompt;
   * the returned state is read back from the OS rather than assumed.
   */
  const permissionRequestHandler = async (event: IpcMainInvokeEvent) => {
    try {
      assertValidIpcSender(event);
      try {
        await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
          fetchWindowIcons: false,
        });
      } catch {
        // The OS may still report a denied status; fall through to read it.
      }
      return {
        success: true,
        data: { permission: { screen: readScreenPermission() } },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to request capture permission."),
      };
    }
  };

  const startHandler = async (event: IpcMainInvokeEvent, request?: unknown) => {
    try {
      assertValidIpcSender(event);
      const input = asObject(request);
      const sourceId = typeof input.sourceId === "string" ? input.sourceId.trim() : "";
      if (!sourceId) {
        return { success: false, error: new Error("Capture sourceId is required.") };
      }
      if (!isValidSourceId(sourceId)) {
        return { success: false, error: new Error("Capture sourceId is invalid.") };
      }
      if (readScreenPermission() === "denied") {
        return { success: false, error: new Error("Screen capture permission is denied by the operating system.") };
      }
      if (sessions.size >= MAX_CAPTURE_SESSIONS) {
        return { success: false, error: new Error("Too many active capture sessions. Stop an existing capture first.") };
      }

      const sessionId = `capture-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const session: CaptureSession = {
        id: sessionId,
        sourceId,
        startedAt: new Date().toISOString(),
        active: true,
      };
      sessions.set(sessionId, session);

      return {
        success: true,
        data: {
          session: {
            sessionId,
            sourceId,
            active: true,
            startedAt: session.startedAt,
          },
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to start capture session."),
      };
    }
  };

  const stopHandler = async (event: IpcMainInvokeEvent, request?: unknown) => {
    try {
      assertValidIpcSender(event);
      const input = asObject(request);
      const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) {
        return { success: false, error: new Error("Capture sessionId is required.") };
      }
      const session = sessions.get(sessionId);
      if (!session) {
        return { success: false, error: new Error("Capture session not found.") };
      }
      session.active = false;
      sessions.delete(sessionId);
      return {
        success: true,
        data: {
          session: {
            sessionId,
            sourceId: session.sourceId,
            active: false,
            startedAt: session.startedAt,
            stoppedAt: new Date().toISOString(),
          },
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to stop capture session."),
      };
    }
  };

  const statusHandler = async (event: IpcMainInvokeEvent, request?: unknown) => {
    try {
      assertValidIpcSender(event);
      const input = asObject(request);
      const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) {
        return { success: false, error: new Error("Capture sessionId is required.") };
      }
      const session = sessions.get(sessionId);
      if (!session) {
        return { success: false, error: new Error("Capture session not found.") };
      }
      return {
        success: true,
        data: {
          session: {
            sessionId: session.id,
            sourceId: session.sourceId,
            active: session.active,
            startedAt: session.startedAt,
            lastFrameAt: session.lastFrameAt ?? null,
          },
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to get capture status."),
      };
    }
  };

  ipcMain.handle(IPC_CHANNELS.CAPTURE_SOURCES_LIST, listSourcesHandler);
  ipcMain.handle(IPC_CHANNELS.CAPTURE_PERMISSION_STATUS, permissionStatusHandler);
  ipcMain.handle(IPC_CHANNELS.CAPTURE_PERMISSION_REQUEST, permissionRequestHandler);
  ipcMain.handle(IPC_CHANNELS.CAPTURE_START, startHandler);
  ipcMain.handle(IPC_CHANNELS.CAPTURE_STOP, stopHandler);
  ipcMain.handle(IPC_CHANNELS.CAPTURE_STATUS, statusHandler);

  return () => {
    sessions.clear();
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_SOURCES_LIST);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_PERMISSION_STATUS);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_PERMISSION_REQUEST);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_START);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_STOP);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_STATUS);
  };
}
