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
//   only metadata and OCR text/guidance events.
// - desktopCapturer access is restricted to this handler boundary.
// - Capture sessions are scoped and disposable.
// - Runtime-bound sessions require an active runtime session owned by the
//   active candidate profile and a real local OCR engine.
// ============================================================================

import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { desktopCapturer, systemPreferences } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";

import type { OCRService } from "../../core/vision/ocr/OCRService";
import type { UnifiedInterviewRuntime } from "../../core/interview/runtime/UnifiedInterviewRuntime";

import {
  ScreenCaptureSampler,
  type ScreenCaptureEvent,
  type ScreenFrame,
  type ScreenCaptureStats,
} from "../vision/ScreenCaptureSampler";
import { captureDesktopSourceFrame } from "../vision/desktopCaptureFrame";

export type {
  ScreenCaptureEvent,
  ScreenCaptureState,
  ScreenCaptureStats,
} from "../vision/ScreenCaptureSampler";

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
  /** Unified runtime that receives OCR text as `screen_context` input. */
  readonly runtime?: UnifiedInterviewRuntime;
  /** Local OCR service (for example Windows WinRT OCR). */
  readonly ocrService?: OCRService;
  /** Lazily create the local OCR service. Returning undefined means unavailable. */
  readonly createOcrService?: () => OCRService | undefined;
  /** Active candidate profile resolver used to enforce session ownership. */
  readonly getActiveProfileId?: () => string | undefined;
  /** Fan-out for capture events (for example main + overlay windows). */
  readonly broadcastEvent?: (event: ScreenCaptureEvent) => void;
  /** Test seam for screen frame acquisition. */
  readonly captureFrame?: (options: {
    readonly sourceId: string;
    readonly maxWidth: number;
    readonly maxHeight: number;
    readonly signal: AbortSignal;
  }) => Promise<ScreenFrame | null>;
  /** Sampling interval; clamped by the sampler (minimum 500ms). */
  readonly samplingIntervalMs?: number;
  readonly maxConsecutiveFailures?: number;
}

interface CaptureSession {
  readonly id: string;
  readonly sourceId: string;
  readonly runtimeSessionId?: string;
  readonly startedAt: string;
  active: boolean;
  paused: boolean;
  sampling: boolean;
  lastFrameAt?: string;
  sampler?: ScreenCaptureSampler;
}

interface CaptureEventSink {
  readonly isDestroyed: () => boolean;
  readonly send: (channel: string, ...args: unknown[]) => void;
}

const MAX_CAPTURE_SESSIONS = 32;
const MAX_SOURCE_ID_LENGTH = 256;
const MAX_RUNTIME_SESSION_ID_LENGTH = 128;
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

function isValidRuntimeSessionId(value: string): boolean {
  if (value.length === 0 || value.length > MAX_RUNTIME_SESSION_ID_LENGTH) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

function sessionView(session: CaptureSession) {
  const stats: ScreenCaptureStats | undefined = session.sampler?.getStats();
  return {
    sessionId: session.id,
    sourceId: session.sourceId,
    active: session.active,
    paused: session.paused,
    sampling: session.sampling,
    startedAt: session.startedAt,
    ...(session.runtimeSessionId ? { runtimeSessionId: session.runtimeSessionId } : {}),
    lastFrameAt: session.lastFrameAt ?? null,
    ...(stats ? { stats, state: stats.state } : {}),
  };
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

  const stopSampler = (session: CaptureSession): void => {
    if (!session.sampler) return;
    try {
      session.sampler.stop();
      session.sampler.dispose();
    } catch {
      // Stopping a broken sampler must still release the session record.
    }
    session.paused = false;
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

      let runtimeSessionId: string | undefined;
      if (input.runtimeSessionId !== undefined) {
        if (typeof input.runtimeSessionId !== "string") {
          return { success: false, error: new Error("runtimeSessionId must be a string.") };
        }
        const trimmed = input.runtimeSessionId.trim();
        if (!isValidRuntimeSessionId(trimmed)) {
          return { success: false, error: new Error("runtimeSessionId is invalid.") };
        }
        runtimeSessionId = trimmed;
      }

      let ocrService: OCRService | undefined;
      if (runtimeSessionId) {
        if (!options.runtime) {
          return {
            success: false,
            error: new Error("Screen context is unavailable: no interview runtime is configured."),
          };
        }
        const profileId = options.getActiveProfileId?.();
        if (!profileId) {
          return {
            success: false,
            error: new Error("An active candidate profile is required for screen context."),
          };
        }
        let state: Awaited<ReturnType<UnifiedInterviewRuntime["getState"]>>;
        try {
          state = await options.runtime.getState(runtimeSessionId);
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error : new Error("Interview session not found."),
          };
        }
        if (!state || state.profileId !== profileId) {
          return {
            success: false,
            error: new Error("Session does not belong to the active candidate profile."),
          };
        }
        if (state.status !== "active") {
          return {
            success: false,
            error: new Error("Start the interview session before turning on screen context."),
          };
        }
        ocrService = options.ocrService ?? options.createOcrService?.();
        if (!ocrService) {
          return {
            success: false,
            error: new Error(
              "Screen text recognition is unavailable on this system. No local OCR engine is installed or supported.",
            ),
          };
        }
      }

      const sessionId = `capture-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const session: CaptureSession = {
        id: sessionId,
        sourceId,
        ...(runtimeSessionId ? { runtimeSessionId } : {}),
        startedAt: new Date().toISOString(),
        active: true,
        paused: false,
        sampling: false,
      };

      if (runtimeSessionId && ocrService && options.runtime) {
        const sender = event.sender as unknown as CaptureEventSink;
        const runtime = options.runtime;
        const activeRuntimeSessionId = runtimeSessionId;
        const sampler = new ScreenCaptureSampler({
          sessionId,
          runtimeSessionId: activeRuntimeSessionId,
          sourceId,
          ocrService,
          captureFrame: options.captureFrame ?? captureDesktopSourceFrame,
          intervalMs: options.samplingIntervalMs,
          maxConsecutiveFailures: options.maxConsecutiveFailures,
          onEvent: (payload) => {
            if (payload.type === "frame" && payload.frame?.capturedAt) {
              session.lastFrameAt = new Date(payload.frame.capturedAt).toISOString();
            }
            if (payload.type === "state" && payload.state) {
              session.paused = payload.state === "paused";
              if (payload.state === "error" || payload.state === "stopped") {
                session.active = false;
              }
            }
            if (options.broadcastEvent) {
              try {
                options.broadcastEvent(payload);
              } catch {
                // Overlay fan-out failure must never break capture.
              }
              return;
            }
            try {
              if (typeof sender.send === "function" && !sender.isDestroyed()) {
                sender.send(IPC_CHANNELS.CAPTURE_EVENT, payload);
              }
            } catch {
              // Renderer went away; sampling continues until stopped.
            }
          },
          onSubmitText: (text) =>
            runtime.processQuestion({
              sessionId: activeRuntimeSessionId,
              text,
              source: "screen_context",
              generateAI: false,
            }),
        });
        session.sampler = sampler;
        session.sampling = true;
        sessions.set(sessionId, session);
        try {
          sampler.start();
        } catch (error) {
          stopSampler(session);
          sessions.delete(sessionId);
          throw error;
        }
      } else {
        // Legacy/source-selection session without a runtime binding. No
        // sampling runs; status honestly reports sampling: false.
        sessions.set(sessionId, session);
      }

      return {
        success: true,
        data: {
          session: sessionView(session),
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
      stopSampler(session);
      session.active = false;
      sessions.delete(sessionId);
      return {
        success: true,
        data: {
          session: {
            ...sessionView(session),
            active: false,
            paused: false,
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

  const changePausedHandler = (action: "pause" | "resume") =>
    async (event: IpcMainInvokeEvent, request?: unknown) => {
      try {
        assertValidIpcSender(event);
        const input = asObject(request);
        const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
        if (!sessionId) {
          return { success: false, error: new Error("Capture sessionId is required.") };
        }
        const session = sessions.get(sessionId);
        if (!session || !session.active) {
          return { success: false, error: new Error("Capture session not found.") };
        }
        if (!session.sampler) {
          return {
            success: false,
            error: new Error("Screen sampling is not active for this capture session."),
          };
        }
        if (action === "pause") {
          session.sampler.pause();
          session.paused = session.sampler.state === "paused";
        } else {
          session.sampler.resume();
          session.paused = session.sampler.state === "paused";
        }
        return { success: true, data: { session: sessionView(session) } };
      } catch (error) {
        return {
          success: false,
          error:
            error instanceof Error
              ? error
              : new Error(`Failed to ${action} capture session.`),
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
        data: { session: sessionView(session) },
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
  ipcMain.handle(IPC_CHANNELS.CAPTURE_PAUSE, changePausedHandler("pause"));
  ipcMain.handle(IPC_CHANNELS.CAPTURE_RESUME, changePausedHandler("resume"));
  ipcMain.handle(IPC_CHANNELS.CAPTURE_STATUS, statusHandler);

  return () => {
    for (const session of sessions.values()) {
      stopSampler(session);
    }
    sessions.clear();
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_SOURCES_LIST);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_PERMISSION_STATUS);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_PERMISSION_REQUEST);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_START);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_STOP);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_PAUSE);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_RESUME);
    ipcMain.removeHandler(IPC_CHANNELS.CAPTURE_STATUS);
  };
}
