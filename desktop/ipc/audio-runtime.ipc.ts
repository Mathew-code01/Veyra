// ============================================================================
// FILE: desktop/ipc/audio-runtime.ipc.ts
// PURPOSE:
// IPC handlers connecting live audio capture/transcription to the unified
// interview runtime.
//
// MAIN PROCESS ONLY.
//
// Channels:
//   AUDIO_RUNTIME_SESSION_START   - start a live bridge for an active session
//   AUDIO_RUNTIME_SESSION_STOP    - stop and dispose the bridge
//   AUDIO_RUNTIME_SESSION_PAUSE   - pause transcription for the bridge
//   AUDIO_RUNTIME_SESSION_RESUME  - resume transcription for the bridge
//   AUDIO_RUNTIME_SESSION_STATE   - get bridge + runtime state for a session
//   AUDIO_RUNTIME_CHUNK_INGEST    - accept a bounded PCM chunk captured in the
//                                   trusted renderer and transcribe it in main
//   AUDIO_RUNTIME_EVENT           - main -> renderer state/transcript/error
//                                   events (one-way send)
//   AUDIO_TRANSCRIPT_SUBMIT       - submit transcript text directly to runtime
//                                   (no microphone; used for typed fallback)
//
// SECURITY:
// - IPC handlers validate their sender state and every payload field.
// - Raw audio crosses only from the trusted renderer into main for immediate
//   transcription; it is never persisted, logged, or sent back to the renderer.
// - Chunks are bounded in size and rate to prevent memory/CPU abuse.
// - Only transcript text and guidance reach the runtime/renderer.
// - Profile/session isolation is enforced through the runtime.
// ============================================================================

import type { IpcMain, IpcMainInvokeEvent } from "electron";

import { IPC_CHANNELS } from "../../shared/constants/events";

import type { AudioChunk } from "../../core/audio/AudioCapture";
import type { UnifiedInterviewRuntime } from "../../core/interview/runtime/UnifiedInterviewRuntime";
import type { TranscriptionAdapter } from "../../core/audio/TranscriptionAdapter";

import { AudioCaptureLifecycle } from "../audio/AudioCaptureLifecycle";
import {
  AudioTranscriptionBridge,
  type AudioRuntimeBridgeEvent,
} from "../audio/AudioTranscriptionBridge";
import { rendererMediaPermissionGate } from "../main/sessionPermissions";

export type {
  AudioTranscriptionBridgeState,
  AudioRuntimeBridgeEvent,
  AudioIngestResult,
} from "../audio/AudioTranscriptionBridge";

export interface AudioRuntimeChunkRequest {
  readonly sessionId: string;
  readonly sequence: number;
  readonly timestamp: number;
  readonly durationMs: number;
  readonly sampleRate: number;
  readonly channels: 1 | 2;
  /** Base64-encoded PCM16LE audio bytes captured in the trusted renderer. */
  readonly data: string;
}

export interface AudioRuntimeIpcResult<T = unknown> {
  readonly success: boolean;
  readonly data?: T;
  readonly error?: Error;
}

// ============================================================================
// TYPES
// ============================================================================

export type MicrophonePermission = "granted" | "denied" | "prompt" | "unknown";

export interface TranscriptionAdapterFactoryContext {
  readonly consentGiven: boolean;
}

export interface RegisterAudioRuntimeIpcOptions {
  readonly ipcMain: IpcMain;

  readonly runtime: UnifiedInterviewRuntime;

  /**
   * Factory for the capture lifecycle. Defaults to a navigator-free
   * PushAudioCapture-backed lifecycle. Tests inject a mock.
   */
  readonly createCaptureLifecycle?: () => AudioCaptureLifecycle;

  /**
   * Factory for the transcription adapter. When omitted (or when it returns
   * undefined), microphone-to-runtime transcription is unavailable rather
   * than returning fabricated text.
   */
  readonly createTranscriptionAdapter?: (
    context: TranscriptionAdapterFactoryContext,
  ) => TranscriptionAdapter | undefined | Promise<TranscriptionAdapter | undefined>;

  /**
   * Optional fan-out for runtime events (for example, the floating overlay
   * window). When omitted, events are sent only to the capture sender.
   * Events contain transcript/guidance text and status only — never audio.
   */
  readonly broadcastEvent?: (event: AudioRuntimeBridgeEvent) => void;

  readonly getActiveProfileId: () => string | undefined;

  /** OS microphone permission reader (injected for tests). */
  readonly getMicrophonePermission?: () => MicrophonePermission;

  /** Explicit microphone permission gate shared with Chromium handlers. */
  readonly permissionGate?: Pick<
    typeof rendererMediaPermissionGate,
    "armAudio" | "disarmAudio"
  >;
}

interface AudioRuntimeBridgeHandle {
  readonly sessionId: string;
  readonly senderId?: number;
  readonly bridge: AudioTranscriptionBridge;
  readonly unsubscribeEvents: () => void;
  bytesIngested: number;
  rateWindowStartedAt: number;
  lastSequence: number;
}

export interface AudioRuntimeEventSink {
  readonly isDestroyed: () => boolean;
  readonly send: (channel: string, ...args: unknown[]) => void;
}

const MAX_CHUNK_BASE64_LENGTH = 96 * 1024;
const MAX_CHUNK_BYTES = 64 * 1024;
const MAX_INGEST_BYTES_PER_MINUTE = 8 * 1024 * 1024;
const MAX_CHUNK_DURATION_MS = 10_000;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function assertValidIpcSender(event: IpcMainInvokeEvent): void {
  if (event.sender.isDestroyed()) {
    throw new Error("Veyra IPC request rejected: sender is no longer available.");
  }
}

function assertRequestObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function readSenderId(event: IpcMainInvokeEvent): number | undefined {
  const id = (event.sender as { id?: unknown }).id;
  return typeof id === "number" && Number.isInteger(id) && id > 0 ? id : undefined;
}

function decodeChunkData(value: unknown): Uint8Array {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Audio chunk data is required.");
  }
  if (value.length > MAX_CHUNK_BASE64_LENGTH) {
    throw new Error("Audio chunk is too large.");
  }
  if (value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    throw new Error("Audio chunk data is not valid base64.");
  }
  const data = Uint8Array.from(Buffer.from(value, "base64"));
  if (data.byteLength === 0) {
    throw new Error("Audio chunk data is empty.");
  }
  if (data.byteLength > MAX_CHUNK_BYTES) {
    throw new Error("Audio chunk is too large.");
  }
  return data;
}

export function registerAudioRuntimeIpc(
  options: RegisterAudioRuntimeIpcOptions,
): () => void {
  const { ipcMain, runtime, getActiveProfileId } = options;
  const permissionGate = options.permissionGate ?? rendererMediaPermissionGate;
  const readPermission =
    options.getMicrophonePermission ?? (() => "unknown" as const);

  const createCaptureLifecycle =
    options.createCaptureLifecycle ?? (() => new AudioCaptureLifecycle());

  const bridges = new Map<string, AudioRuntimeBridgeHandle>();

  const requireProfile = (event: IpcMainInvokeEvent): string => {
    assertValidIpcSender(event);
    const profileId = getActiveProfileId();
    if (!profileId) {
      throw new Error("An active candidate profile is required.");
    }
    return profileId;
  };

  const removeBridge = (sessionId: string, disarm = true): void => {
    const handle = bridges.get(sessionId);
    if (!handle) return;
    bridges.delete(sessionId);
    try { handle.unsubscribeEvents(); } catch { /* best effort. */ }
    if (disarm && handle.senderId !== undefined) {
      permissionGate.disarmAudio(handle.senderId);
    }
  };

  const getOrCreateBridge = async (
    event: IpcMainInvokeEvent,
    sessionId: string,
    consentGiven: boolean,
  ): Promise<AudioRuntimeBridgeHandle> => {
    let handle = bridges.get(sessionId);
    if (!handle) {
      if (!options.createTranscriptionAdapter) {
        throw new Error(
          "Audio transcription is unavailable: no transcription provider is configured.",
        );
      }
      const transcriptionAdapter = await options.createTranscriptionAdapter({
        consentGiven,
      });
      if (!transcriptionAdapter) {
        throw new Error(
          "Audio transcription is unavailable: no transcription provider is configured.",
        );
      }
      const captureLifecycle = createCaptureLifecycle();
      const bridge = new AudioTranscriptionBridge({
        runtime,
        captureLifecycle,
        transcriptionAdapter,
        sessionId,
        consentGiven,
      });

      const sender = event.sender as unknown as AudioRuntimeEventSink;
      const unsubscribeEvents = bridge.onEvent((payload) => {
        if (options.broadcastEvent) {
          try {
            options.broadcastEvent(payload);
          } catch {
            // Overlay fan-out failure must never break transcription.
          }
          return;
        }
        try {
          if (!sender.isDestroyed()) {
            sender.send(IPC_CHANNELS.AUDIO_RUNTIME_EVENT, payload);
          }
        } catch {
          // Renderer went away; stop forwarding without crashing main.
        }
      });

      const senderId = readSenderId(event);
      handle = {
        sessionId,
        senderId,
        bridge,
        unsubscribeEvents,
        bytesIngested: 0,
        rateWindowStartedAt: Date.now(),
        lastSequence: -1,
      };
      bridges.set(sessionId, handle);
    }
    return handle;
  };

  // --------------------------------------------------------------------------
  // AUDIO_RUNTIME_SESSION_START
  // --------------------------------------------------------------------------

  const startHandler = async (
    event: IpcMainInvokeEvent,
    request?: unknown,
  ): Promise<{ readonly success: boolean; readonly data?: unknown; readonly error?: Error }> => {
    try {
      const profileId = requireProfile(event);
      const input = assertRequestObject(request);
      const sessionId =
        typeof input.sessionId === "string" && input.sessionId.trim()
          ? input.sessionId.trim()
          : `audio-runtime-${Date.now()}`;
      const consentGiven = input.consentGiven === true;
      const permissionGranted = input.permissionGranted === true;

      // Defence in depth: the bridge may only attach to a runtime session
      // owned by the active profile (re-checked when the runtime is real).
      if (typeof (runtime as { getState?: unknown }).getState === "function") {
        const state = await runtime.getState(sessionId);
        if (!state || state.profileId !== profileId) {
          return {
            success: false,
            error: new Error("Session does not belong to the active candidate profile."),
          };
        }
      }

      const currentPermission = readPermission();
      if (currentPermission === "denied") {
        return {
          success: false,
          error: new Error(
            "Microphone permission is denied by the operating system. Enable microphone access in system settings and try again.",
          ),
        };
      }

      const handle = await getOrCreateBridge(event, sessionId, consentGiven);
      try {
        await handle.bridge.start(permissionGranted ? { permissionGranted: true } : {});
      } catch (error) {
        await handle.bridge.dispose().catch(() => undefined);
        removeBridge(sessionId);
        throw error;
      }

      if (handle.senderId !== undefined) {
        permissionGate.armAudio(handle.senderId);
      }

      return { success: true, data: handle.bridge.state };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to start audio runtime session."),
      };
    }
  };

  // --------------------------------------------------------------------------
  // AUDIO_RUNTIME_SESSION_STOP
  // --------------------------------------------------------------------------

  const stopHandler = async (
    event: IpcMainInvokeEvent,
    request?: unknown,
  ): Promise<{ readonly success: boolean; readonly data?: unknown; readonly error?: Error }> => {
    try {
      requireProfile(event);
      const input = assertRequestObject(request);
      const sessionId =
        typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) {
        return { success: false, error: new Error("sessionId is required.") };
      }

      const handle = bridges.get(sessionId);
      if (!handle) {
        return { success: false, error: new Error("Audio runtime session not found.") };
      }

      await handle.bridge.stop();
      await handle.bridge.dispose();
      removeBridge(sessionId);

      return { success: true, data: { sessionId } };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to stop audio runtime session."),
      };
    }
  };

  // --------------------------------------------------------------------------
  // PAUSE / RESUME
  // --------------------------------------------------------------------------

  const changeStateHandler = (action: "pause" | "resume") =>
    async (
      event: IpcMainInvokeEvent,
      request?: unknown,
    ): Promise<{ readonly success: boolean; readonly data?: unknown; readonly error?: Error }> => {
      try {
        requireProfile(event);
        const input = assertRequestObject(request);
        const sessionId =
          typeof input.sessionId === "string" ? input.sessionId.trim() : "";
        if (!sessionId) {
          return { success: false, error: new Error("sessionId is required.") };
        }
        const handle = bridges.get(sessionId);
        if (!handle) {
          return { success: false, error: new Error("Audio runtime session not found.") };
        }
        if (action === "pause") {
          await handle.bridge.pause();
        } else {
          await handle.bridge.resume();
        }
        return { success: true, data: handle.bridge.state };
      } catch (error) {
        return {
          success: false,
          error:
            error instanceof Error
              ? error
              : new Error(`Failed to ${action} audio runtime session.`),
        };
      }
    };

  // --------------------------------------------------------------------------
  // AUDIO_RUNTIME_SESSION_STATE
  // --------------------------------------------------------------------------

  const stateHandler = async (
    event: IpcMainInvokeEvent,
    request?: unknown,
  ): Promise<{ readonly success: boolean; readonly data?: unknown; readonly error?: Error }> => {
    try {
      requireProfile(event);
      const input = assertRequestObject(request);
      const sessionId =
        typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) {
        return { success: false, error: new Error("sessionId is required.") };
      }

      const handle = bridges.get(sessionId);
      if (!handle) {
        return { success: false, error: new Error("Audio runtime session not found.") };
      }

      return { success: true, data: handle.bridge.state };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to get audio runtime session state."),
      };
    }
  };

  // --------------------------------------------------------------------------
  // AUDIO_RUNTIME_CHUNK_INGEST
  // --------------------------------------------------------------------------

  const ingestHandler = async (
    event: IpcMainInvokeEvent,
    request?: unknown,
  ): Promise<{ readonly success: boolean; readonly data?: unknown; readonly error?: Error }> => {
    try {
      requireProfile(event);
      const input = assertRequestObject(request);
      const sessionId =
        typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) {
        return { success: false, error: new Error("sessionId is required.") };
      }
      const handle = bridges.get(sessionId);
      if (!handle) {
        return { success: false, error: new Error("Audio runtime session not found.") };
      }

      const sequence = input.sequence;
      if (
        typeof sequence !== "number" ||
        !Number.isInteger(sequence) ||
        sequence < 0 ||
        sequence > 1_000_000 ||
        sequence <= handle.lastSequence
      ) {
        return { success: false, error: new Error("Audio chunk sequence is invalid.") };
      }
      const timestamp = input.timestamp;
      const now = Date.now();
      if (
        typeof timestamp !== "number" ||
        !Number.isFinite(timestamp) ||
        timestamp < now - 10 * 60 * 1000 ||
        timestamp > now + 60 * 1000
      ) {
        return { success: false, error: new Error("Audio chunk timestamp is invalid.") };
      }
      const durationMs = input.durationMs;
      if (
        typeof durationMs !== "number" ||
        !Number.isFinite(durationMs) ||
        durationMs < 20 ||
        durationMs > MAX_CHUNK_DURATION_MS
      ) {
        return { success: false, error: new Error("Audio chunk duration is invalid.") };
      }
      const sampleRate = input.sampleRate;
      if (
        typeof sampleRate !== "number" ||
        !Number.isInteger(sampleRate) ||
        sampleRate < 8_000 ||
        sampleRate > 48_000
      ) {
        return { success: false, error: new Error("Audio chunk sample rate is invalid.") };
      }
      const channels = input.channels;
      if (channels !== 1 && channels !== 2) {
        return { success: false, error: new Error("Audio chunk channel count is invalid.") };
      }

      const data = decodeChunkData(input.data);

      if (now - handle.rateWindowStartedAt > 60_000) {
        handle.rateWindowStartedAt = now;
        handle.bytesIngested = 0;
      }
      if (handle.bytesIngested + data.byteLength > MAX_INGEST_BYTES_PER_MINUTE) {
        return {
          success: false,
          error: new Error("Audio capture rate limit exceeded. Start a new capture session."),
        };
      }
      handle.bytesIngested += data.byteLength;
      handle.lastSequence = sequence;

      const chunk: AudioChunk = {
        id: `ipc-audio-${sessionId}-${sequence}`,
        sequence,
        timestamp,
        durationMs,
        data,
        format: {
          sampleRate,
          channels,
          sampleFormat: "pcm_s16le",
          bitDepth: 16,
        },
      };

      const result = await handle.bridge.ingestChunk(chunk);
      return { success: true, data: result };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to ingest audio chunk."),
      };
    }
  };

  // --------------------------------------------------------------------------
  // AUDIO_TRANSCRIPT_SUBMIT (no microphone; typed fallback / testing)
  // --------------------------------------------------------------------------

  const submitHandler = async (
    event: IpcMainInvokeEvent,
    request?: unknown,
  ): Promise<{ readonly success: boolean; readonly data?: unknown; readonly error?: Error }> => {
    try {
      requireProfile(event);
      const input = assertRequestObject(request);
      const sessionId =
        typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      const text = typeof input.text === "string" ? input.text : "";
      if (!sessionId || !text.trim()) {
        return { success: false, error: new Error("sessionId and text are required.") };
      }
      if (text.length > 8_000) {
        return { success: false, error: new Error("Transcript text is too long.") };
      }

      const result = await runtime.processQuestion({
        sessionId,
        text,
        source: "voice_transcript",
        generateAI: false,
      });

      return { success: true, data: result };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error("Failed to submit transcript to runtime."),
      };
    }
  };

  ipcMain.handle(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_START, startHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_STOP, stopHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_PAUSE, changeStateHandler("pause"));
  ipcMain.handle(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_RESUME, changeStateHandler("resume"));
  ipcMain.handle(IPC_CHANNELS.AUDIO_RUNTIME_SESSION_STATE, stateHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_RUNTIME_CHUNK_INGEST, ingestHandler);
  ipcMain.handle(IPC_CHANNELS.AUDIO_TRANSCRIPT_SUBMIT, submitHandler);

  return () => {
    for (const ch of [
      IPC_CHANNELS.AUDIO_RUNTIME_SESSION_START,
      IPC_CHANNELS.AUDIO_RUNTIME_SESSION_STOP,
      IPC_CHANNELS.AUDIO_RUNTIME_SESSION_PAUSE,
      IPC_CHANNELS.AUDIO_RUNTIME_SESSION_RESUME,
      IPC_CHANNELS.AUDIO_RUNTIME_SESSION_STATE,
      IPC_CHANNELS.AUDIO_RUNTIME_CHUNK_INGEST,
      IPC_CHANNELS.AUDIO_TRANSCRIPT_SUBMIT,
    ]) {
      ipcMain.removeHandler(ch);
    }
    for (const sessionId of [...bridges.keys()]) {
      const handle = bridges.get(sessionId);
      removeBridge(sessionId);
      if (handle) {
        void handle.bridge.dispose();
      }
    }
    bridges.clear();
  };
}
