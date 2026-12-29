// ============================================================================
// FILE: desktop/ipc/audio.ipc.ts
//
// PURPOSE:
// IPC handlers for microphone permission state and legacy audio-session
// compatibility channels.
//
// MAIN PROCESS ONLY.
//
// Microphone capture itself happens in the trusted renderer (Web Media APIs
// do not exist in Electron main). The live path is:
//
//   audio.permission.request  -> arms the deny-by-default media gate
//   renderer getUserMedia    -> Chromium consults sessionPermissions gate
//   audioRuntime API         -> bounded PCM chunk ingestion + transcription
//
// The legacy `audio.session.*` channels do not create a fake capture session;
// they validate input and report that direct main-process capture is not
// supported.
//
// SECURITY:
// - IPC handlers validate their sender state and request IDs.
// - No raw audio buffers cross this boundary.
// - Microphone media permission is armed only after an explicit trusted
//   request and an OS permission check that is not denied.
// ============================================================================

import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { systemPreferences } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";

import type {
  AudioListDevicesRequest,
  AudioListDevicesResult,
  AudioPermissionRequest,
  AudioPermissionResult,
  AudioSessionStartRequest,
  AudioSessionStartResult,
  AudioSessionStopRequest,
  AudioSessionStopResult,
  AudioSessionStateRequest,
  AudioSessionStateResult,
  AudioTranscriptStateRequest,
  AudioTranscriptStateResult,
  AudioMetricsRequest,
  AudioMetricsResult,
} from "../../shared/contracts/audio.contract";

import { rendererMediaPermissionGate } from "../main/sessionPermissions";

export interface RegisterAudioIpcOptions {
  readonly ipcMain: IpcMain;

  /**
   * Optional transcription engine factory retained for compatibility with
   * existing composition code. Direct capture no longer uses it here.
   */
  readonly createTranscriptionEngine?: () => {
    readonly engine: import("../../core/audio/TranscriptionEngine").TranscriptionEngine;
  };

  /** Gate shared with the Chromium permission handlers. */
  readonly permissionGate?: Pick<
    typeof rendererMediaPermissionGate,
    "armAudio" | "disarmAudio"
  >;
}

type MicrophonePermission = "granted" | "denied" | "prompt" | "unknown";

function assertValidIpcSender(event: IpcMainInvokeEvent): void {
  if (event.sender.isDestroyed()) {
    throw new Error(
      "Veyra IPC request rejected: sender is no longer available.",
    );
  }
}

function assertRequestObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function mapMicrophonePermission(raw: string | undefined): MicrophonePermission {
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

function readMicrophonePermission(): MicrophonePermission {
  try {
    const raw = systemPreferences?.getMediaAccessStatus?.("microphone");
    return mapMicrophonePermission(raw);
  } catch {
    return "unknown";
  }
}

function isValidAudioSessionId(id: string): boolean {
  if (!id || id.length > 128) return false;
  for (const character of id) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

export function registerAudioIpc(
  options: RegisterAudioIpcOptions,
): () => void {
  const { ipcMain } = options;
  const permissionGate = options.permissionGate ?? rendererMediaPermissionGate;

  const armForSender = (event: IpcMainInvokeEvent): void => {
    const id = (event.sender as { id?: unknown }).id;
    if (typeof id === "number" && Number.isInteger(id) && id > 0) {
      permissionGate.armAudio(id);
    }
  };

  const devicesHandler = async (
    event: IpcMainInvokeEvent,
    _request?: AudioListDevicesRequest,
  ): Promise<AudioListDevicesResult> => {
    try {
      assertValidIpcSender(event);
      // Electron main has no navigator.mediaDevices. Device enumeration is
      // performed by the trusted renderer after microphone permission is
      // granted; this main-process endpoint intentionally reports no devices
      // rather than inventing a list.
      return { success: true, data: { devices: [] } };
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error ? error : new Error("Failed to list audio devices."),
      };
    }
  };

  const permissionStatusHandler = async (
    event: IpcMainInvokeEvent,
    _request?: AudioPermissionRequest,
  ): Promise<AudioPermissionResult> => {
    try {
      assertValidIpcSender(event);
      return {
        success: true,
        data: { permission: { microphone: readMicrophonePermission() } },
      };
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error
            : new Error("Failed to check audio permission status."),
      };
    }
  };

  /**
   * Explicit user-initiated microphone permission request.
   *
   * On macOS this asks the OS. The result is read back from the OS. On all
   * platforms where the OS does not report denial, the Chromium media gate is
   * armed for this sender so the renderer's getUserMedia call can proceed.
   * Camera/video is never approved.
   */
  const permissionRequestHandler = async (
    event: IpcMainInvokeEvent,
    _request?: AudioPermissionRequest,
  ): Promise<AudioPermissionResult> => {
    assertValidIpcSender(event);

    try {
      if (
        process.platform === "darwin" &&
        typeof systemPreferences?.askForMediaAccess === "function"
      ) {
        try {
          await systemPreferences.askForMediaAccess("microphone");
        } catch {
          // Fall through to the actual permission status.
        }
      }
      const current = readMicrophonePermission();
      if (current !== "denied") {
        armForSender(event);
      }
      return {
        success: true,
        data: {
          permission: {
            microphone: current === "unknown" ? "prompt" : current,
          },
        },
      };
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error
            : new Error("Failed to request audio permission."),
      };
    }
  };

  const directCaptureUnavailable = (): Error =>
    new Error(
      "Direct main-process audio capture is unavailable. Start the microphone from the live interview workspace so the trusted renderer can capture audio after permission is granted.",
    );

  const sessionStartHandler = async (
    event: IpcMainInvokeEvent,
    request?: AudioSessionStartRequest,
  ): Promise<AudioSessionStartResult> => {
    assertValidIpcSender(event);
    const input = assertRequestObject(request);
    if (input.sessionId !== undefined && typeof input.sessionId !== "string") {
      return { success: false, error: new Error("Audio session ID must be a string.") };
    }
    const providedId =
      typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    if (providedId && !isValidAudioSessionId(providedId)) {
      return { success: false, error: new Error("Audio session ID is invalid.") };
    }
    return { success: false, error: directCaptureUnavailable() };
  };

  const sessionStopHandler = async (
    event: IpcMainInvokeEvent,
    request?: AudioSessionStopRequest,
  ): Promise<AudioSessionStopResult> => {
    assertValidIpcSender(event);
    const input = assertRequestObject(request);
    const sessionId =
      typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    if (!sessionId) {
      return { success: false, error: new Error("Audio session ID is required.") };
    }
    return {
      success: false,
      error: new Error(`Audio session "${sessionId}" not found.`),
    };
  };

  const sessionStateHandler = async (
    event: IpcMainInvokeEvent,
    request?: AudioSessionStateRequest,
  ): Promise<AudioSessionStateResult> => {
    assertValidIpcSender(event);
    const input = assertRequestObject(request);
    const sessionId =
      typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    if (!sessionId) {
      return { success: false, error: new Error("Audio session ID is required.") };
    }
    return {
      success: false,
      error: new Error(`Audio session "${sessionId}" not found.`),
    };
  };

  const transcriptStateHandler = async (
    event: IpcMainInvokeEvent,
    request?: AudioTranscriptStateRequest,
  ): Promise<AudioTranscriptStateResult> => {
    assertValidIpcSender(event);
    const input = assertRequestObject(request);
    const sessionId =
      typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    if (!sessionId) {
      return { success: false, error: new Error("Audio session ID is required.") };
    }
    return {
      success: false,
      error: new Error(`Audio session "${sessionId}" not found.`),
    };
  };

  const metricsHandler = async (
    event: IpcMainInvokeEvent,
    request?: AudioMetricsRequest,
  ): Promise<AudioMetricsResult> => {
    assertValidIpcSender(event);
    const input = assertRequestObject(request);
    const sessionId =
      typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    if (!sessionId) {
      return { success: false, error: new Error("Audio session ID is required.") };
    }
    return {
      success: false,
      error: new Error(`Audio session "${sessionId}" not found.`),
    };
  };

  const unavailableTranscriptEventHandler = async (event: IpcMainInvokeEvent) => {
    try {
      assertValidIpcSender(event);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Veyra IPC request rejected."),
      };
    }
    return {
      success: false,
      error: new Error("Transcript events are streamed, not queried."),
    };
  };

  ipcMain.handle(IPC_CHANNELS.AUDIO_DEVICES_LIST, devicesHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_PERMISSION_STATUS, permissionStatusHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_PERMISSION_REQUEST, permissionRequestHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_SESSION_START, sessionStartHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_SESSION_STOP, sessionStopHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_SESSION_STATE, sessionStateHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_TRANSCRIPT_STATE, transcriptStateHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_METRICS, metricsHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_TRANSCRIPT_PARTIAL, unavailableTranscriptEventHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_TRANSCRIPT_FINAL, unavailableTranscriptEventHandler);

  return () => {
    for (const channel of [
      IPC_CHANNELS.AUDIO_DEVICES_LIST,
      IPC_CHANNELS.AUDIO_PERMISSION_STATUS,
      IPC_CHANNELS.AUDIO_PERMISSION_REQUEST,
      IPC_CHANNELS.AUDIO_SESSION_START,
      IPC_CHANNELS.AUDIO_SESSION_STOP,
      IPC_CHANNELS.AUDIO_SESSION_STATE,
      IPC_CHANNELS.AUDIO_TRANSCRIPT_STATE,
      IPC_CHANNELS.AUDIO_METRICS,
      IPC_CHANNELS.AUDIO_TRANSCRIPT_PARTIAL,
      IPC_CHANNELS.AUDIO_TRANSCRIPT_FINAL,
    ]) {
      ipcMain.removeHandler(channel);
    }
  };
}
