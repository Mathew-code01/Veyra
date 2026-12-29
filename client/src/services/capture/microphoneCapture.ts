// ============================================================================
// FILE: client/src/services/capture/microphoneCapture.ts
//
// PURPOSE:
// Renderer-side microphone capture for live interviews.
//
// ARCHITECTURE:
// - Web Media APIs (getUserMedia, AudioContext) only exist in the renderer.
// - Microphone permission is requested explicitly through main first, which
//   arms the deny-by-default Chromium media gate for this webContents.
// - PCM16 mono chunks are streamed to main over validated IPC for real
//   transcription. Raw audio is never persisted or returned to the renderer.
// - Transcription/guidance events are delivered separately by main through
//   `audioRuntime.onEvent` (see LiveInterview).
//
// FAILURE HANDLING:
// - Permission denial, missing/busy devices, disconnects, and provider
//   unavailability produce explicit, actionable errors — never fake audio.
// ============================================================================

import type {
  AudioRuntimeBridgeEvent,
  AudioRuntimeChunkRequest,
  AudioTranscriptionBridgeState,
} from "../../../../desktop/ipc/audio-runtime.ipc";

export const MICROPHONE_SAMPLE_RATE = 16_000;
export const MICROPHONE_CHUNK_SAMPLES = 4096;
export const MICROPHONE_CHANNELS = 1;

export type MicrophoneState =
  | "idle"
  | "requesting-permission"
  | "starting"
  | "listening"
  | "paused"
  | "stopping"
  | "stopped"
  | "error";

export type MicrophoneErrorCode =
  | "permission-denied"
  | "device-not-found"
  | "device-busy"
  | "device-disconnected"
  | "unsupported"
  | "transcription-unavailable"
  | "runtime-error";

export class MicrophoneCaptureError extends Error {
  public readonly code: MicrophoneErrorCode;

  public constructor(code: MicrophoneErrorCode, message: string) {
    super(message);
    this.name = "MicrophoneCaptureError";
    this.code = code;
  }
}

export interface MicrophoneCaptureApi {
  requestPermission(): Promise<{
    readonly success: boolean;
    readonly data?: { readonly permission?: { readonly microphone?: string } };
    readonly error?: Error;
  }>;
  startLiveSession(request: {
    readonly sessionId: string;
    readonly consentGiven?: boolean;
    readonly permissionGranted?: boolean;
  }): Promise<{
    readonly success: boolean;
    readonly data?: AudioTranscriptionBridgeState;
    readonly error?: Error;
  }>;
  pauseLiveSession(request: {
    readonly sessionId: string;
  }): Promise<{ readonly success: boolean; readonly error?: Error }>;
  resumeLiveSession(request: {
    readonly sessionId: string;
  }): Promise<{ readonly success: boolean; readonly error?: Error }>;
  stopLiveSession(request: {
    readonly sessionId: string;
  }): Promise<{ readonly success: boolean; readonly error?: Error }>;
  ingestChunk(request: AudioRuntimeChunkRequest): Promise<{
    readonly success: boolean;
    readonly error?: Error;
  }>;
}

export interface MicrophoneCaptureOptions {
  readonly sessionId: string;
  readonly deviceId?: string;
  /** Explicit user consent for cloud transcription, when a cloud adapter is used. */
  readonly consentGiven?: boolean;
  readonly api?: MicrophoneCaptureApi;
  readonly onStateChange?: (state: MicrophoneState, detail?: string) => void;
  readonly onError?: (error: MicrophoneCaptureError) => void;
  /** Called for every forwarded chunk; useful for level/status UI. */
  readonly onChunkSent?: (info: {
    readonly sequence: number;
    readonly durationMs: number;
    readonly droppedChunks: number;
  }) => void;
  /** Test seams (default to browser APIs). */
  readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  readonly createAudioContext?: (options: AudioContextOptions) => AudioContext;
  readonly enumerateDevices?: () => Promise<readonly MediaDeviceInfo[]>;
  readonly addDeviceChangeListener?: (listener: () => void) => () => void;
}

/**
 * Convert mono float samples in [-1, 1] to little-endian signed 16-bit PCM
 * and encode the bytes as standard base64 (for bounded JSON IPC transport).
 */
export function encodePcm16ToBase64(samples: Float32Array): string {
  const byteLength = samples.length * 2;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const raw = samples[i] ?? 0;
    const clamped = raw > 1 ? 1 : raw < -1 ? -1 : raw;
    const value = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, value, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const step = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += step) {
    const slice = bytes.subarray(offset, Math.min(offset + step, bytes.length));
    let chunk = "";
    for (let i = 0; i < slice.length; i += 1) {
      chunk += String.fromCharCode(slice[i]!);
    }
    binary += chunk;
  }
  return btoa(binary);
}

export function describeMicrophoneError(error: unknown): MicrophoneCaptureError {
  if (error instanceof MicrophoneCaptureError) return error;
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new MicrophoneCaptureError(
        "permission-denied",
        "Microphone access was denied. Allow microphone access for VEYRA in your operating system privacy settings, then try again.",
      );
    case "NotFoundError":
    case "DevicesNotFoundError":
      return new MicrophoneCaptureError(
        "device-not-found",
        "No microphone was found. Connect a microphone and try again.",
      );
    case "NotReadableError":
    case "TrackStartError":
      return new MicrophoneCaptureError(
        "device-busy",
        "The microphone is unavailable or in use by another application. Close the other app or choose another microphone, then try again.",
      );
    case "OverconstrainedError":
      return new MicrophoneCaptureError(
        "device-not-found",
        "The selected microphone is no longer available. Choose another microphone and try again.",
      );
    default:
      return new MicrophoneCaptureError(
        "runtime-error",
        error instanceof Error && error.message
          ? error.message
          : "Microphone capture could not start.",
      );
  }
}

function resolveDefaultApi(): MicrophoneCaptureApi {
  const veyra = typeof window !== "undefined" ? window.veyra : undefined;
  if (!veyra?.audio || !veyra.audioRuntime) {
    throw new MicrophoneCaptureError(
      "unsupported",
      "Microphone capture is available in VEYRA Desktop only.",
    );
  }
  return {
    requestPermission: () => veyra.audio.requestPermission(),
    startLiveSession: (request) => veyra.audioRuntime.startLiveSession(request),
    pauseLiveSession: (request) => veyra.audioRuntime.pauseLiveSession(request),
    resumeLiveSession: (request) => veyra.audioRuntime.resumeLiveSession(request),
    stopLiveSession: (request) => veyra.audioRuntime.stopLiveSession(request),
    ingestChunk: (request) => veyra.audioRuntime.ingestChunk(request),
  };
}

export class MicrophoneCapture {
  private readonly options: MicrophoneCaptureOptions;

  private readonly api: MicrophoneCaptureApi;

  private _state: MicrophoneState = "idle";

  private stream: MediaStream | null = null;

  private audioContext: AudioContext | null = null;

  private sourceNode: MediaStreamAudioSourceNode | null = null;

  private processorNode: ScriptProcessorNode | null = null;

  private gainNode: GainNode | null = null;

  private activeTrack: MediaStreamTrack | null = null;

  private unsubscribeDeviceChange: (() => void) | null = null;

  private trackEndedHandler: (() => void) | null = null;

  private sequence = 0;

  private sampleRate = MICROPHONE_SAMPLE_RATE;

  private inFlightChunks = 0;

  private droppedChunks = 0;

  private runtimeStopRequested = false;

  private errorReported = false;

  public constructor(options: MicrophoneCaptureOptions) {
    if (!options.sessionId) {
      throw new MicrophoneCaptureError(
        "runtime-error",
        "A live session is required before starting the microphone.",
      );
    }
    this.options = options;
    this.api = options.api ?? resolveDefaultApi();
  }

  public get state(): MicrophoneState {
    return this._state;
  }

  public get isActive(): boolean {
    return this._state === "listening" || this._state === "paused";
  }

  private setState(state: MicrophoneState, detail?: string): void {
    this._state = state;
    this.options.onStateChange?.(state, detail);
  }

  private reportError(error: MicrophoneCaptureError, state: MicrophoneState = "error"): void {
    this.errorReported = true;
    this.setState(state, error.message);
    this.options.onError?.(error);
  }

  private getMediaDevices(): MediaDevices {
    const mediaDevices =
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
      throw new MicrophoneCaptureError(
        "unsupported",
        "This environment does not provide microphone capture.",
      );
    }
    return mediaDevices;
  }

  private async getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
    if (this.options.getUserMedia) {
      return this.options.getUserMedia(constraints);
    }
    return this.getMediaDevices().getUserMedia(constraints);
  }

  private createAudioContext(): AudioContext {
    if (this.options.createAudioContext) {
      return this.options.createAudioContext({ sampleRate: MICROPHONE_SAMPLE_RATE });
    }
    const Context =
      typeof window !== "undefined"
        ? window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!Context) {
      throw new MicrophoneCaptureError(
        "unsupported",
        "This environment does not support audio processing.",
      );
    }
    return new Context({ sampleRate: MICROPHONE_SAMPLE_RATE });
  }

  private enumerateDevices(): Promise<readonly MediaDeviceInfo[]> {
    if (this.options.enumerateDevices) {
      return this.options.enumerateDevices();
    }
    const mediaDevices = this.getMediaDevices();
    if (typeof mediaDevices.enumerateDevices !== "function") {
      return Promise.resolve([]);
    }
    return mediaDevices.enumerateDevices();
  }

  private registerDeviceChange(listener: () => void): () => void {
    if (this.options.addDeviceChangeListener) {
      return this.options.addDeviceChangeListener(listener);
    }
    const mediaDevices =
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (mediaDevices && typeof mediaDevices.addEventListener === "function") {
      mediaDevices.addEventListener("devicechange", listener);
      return () => mediaDevices.removeEventListener("devicechange", listener);
    }
    return () => undefined;
  }

  /**
   * Start capture. Must be invoked from an explicit user action.
   */
  public async start(): Promise<void> {
    if (this._state !== "idle" && this._state !== "stopped" && this._state !== "error") {
      throw new MicrophoneCaptureError(
        "runtime-error",
        "Microphone capture is already active.",
      );
    }
    this.errorReported = false;
    this.runtimeStopRequested = false;
    this.sequence = 0;
    this.inFlightChunks = 0;
    this.droppedChunks = 0;

    try {
      this.setState("requesting-permission");
      const permission = await this.api.requestPermission();
      if (!permission.success) {
        throw new MicrophoneCaptureError(
          "permission-denied",
          permission.error?.message ??
            "Microphone permission could not be requested.",
        );
      }
      const microphone = permission.data?.permission?.microphone;
      if (microphone === "denied") {
        throw new MicrophoneCaptureError(
          "permission-denied",
          "Microphone access is blocked. Allow microphone access for VEYRA in your operating system privacy settings, then try again.",
        );
      }

      this.setState("starting");
      const audioConstraints: MediaTrackConstraints = {
        channelCount: MICROPHONE_CHANNELS,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (this.options.deviceId) {
        audioConstraints.deviceId = { exact: this.options.deviceId };
      }
      let stream: MediaStream;
      try {
        stream = await this.getUserMedia({ audio: audioConstraints, video: false });
      } catch (cause) {
        throw describeMicrophoneError(cause);
      }
      this.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) {
        this.cleanupAudioGraph();
        throw new MicrophoneCaptureError(
          "device-not-found",
          "No microphone audio track is available.",
        );
      }
      this.activeTrack = track;

      // Build the audio graph converts native-rate microphone audio to mono
      // PCM16 chunks. A zero-gain sink keeps the graph processing without
      // playing the microphone back through the speakers.
      const context = this.createAudioContext();
      this.audioContext = context;
      this.sampleRate =
        Number.isFinite(context.sampleRate) && context.sampleRate > 0
          ? Math.round(context.sampleRate)
          : MICROPHONE_SAMPLE_RATE;
      if (typeof context.resume === "function") {
        try {
          await context.resume();
        } catch {
          // Some environments start suspended without user gesture; chunks
          // simply will not arrive until resumed, which is reported honestly.
        }
      }

      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(
        MICROPHONE_CHUNK_SAMPLES,
        MICROPHONE_CHANNELS,
        MICROPHONE_CHANNELS,
      );
      const gain = context.createGain();
      gain.gain.value = 0;
      processor.onaudioprocess = (event) => this.handleAudioProcess(event);
      source.connect(processor);
      processor.connect(gain);
      gain.connect(context.destination);
      this.sourceNode = source;
      this.processorNode = processor;
      this.gainNode = gain;

      const started = await this.api.startLiveSession({
        sessionId: this.options.sessionId,
        consentGiven: this.options.consentGiven === true,
        permissionGranted: true,
      });
      if (!started.success) {
        this.cleanupAudioGraph();
        throw new MicrophoneCaptureError(
          "transcription-unavailable",
          started.error?.message ??
            "Audio transcription is unavailable: no transcription provider is configured.",
        );
      }

      this.trackEndedHandler = () => this.handleTrackEnded();
      track.addEventListener("ended", this.trackEndedHandler);
      this.unsubscribeDeviceChange = this.registerDeviceChange(() => {
        void this.checkDeviceStillPresent();
      });

      this.setState(
        "listening",
        `Listening with ${started.data?.provider ?? "configured transcription provider"}.`,
      );
    } catch (cause) {
      const error = describeMicrophoneError(cause);
      await this.teardown(false);
      if (!this.errorReported) {
        this.reportError(error);
      }
      throw error;
    }
  }

  private handleAudioProcess(event: AudioProcessingEvent): void {
    if (this._state !== "listening" || this.runtimeStopRequested) return;
    if (this.inFlightChunks >= 3) {
      this.droppedChunks += 1;
      return;
    }
    const input = event.inputBuffer;
    const samples = input.getChannelData(0);
    if (!samples || samples.length === 0) return;
    const durationMs = Math.max(
      20,
      Math.round((samples.length / this.sampleRate) * 1000),
    );
    const sequence = this.sequence;
    this.sequence += 1;
    this.inFlightChunks += 1;
    let data: string;
    try {
      data = encodePcm16ToBase64(samples);
    } catch {
      this.inFlightChunks -= 1;
      return;
    }
    const request: AudioRuntimeChunkRequest = {
      sessionId: this.options.sessionId,
      sequence,
      timestamp: Date.now(),
      durationMs,
      sampleRate: this.sampleRate,
      channels: MICROPHONE_CHANNELS,
      data,
    };
    this.options.onChunkSent?.({
      sequence,
      durationMs,
      droppedChunks: this.droppedChunks,
    });
    void this.api
      .ingestChunk(request)
      .then((result) => {
        if (!result.success && !this.errorReported && this.isActive) {
          const message =
            result.error?.message ?? "Audio chunks could not be transcribed.";
          this.options.onError?.(
            new MicrophoneCaptureError("runtime-error", message),
          );
        }
      })
      .catch(() => {
        // IPC failures during shutdown are expected; a running capture reports
        // through the result path above.
      })
      .finally(() => {
        this.inFlightChunks = Math.max(0, this.inFlightChunks - 1);
      });
  }

  private async checkDeviceStillPresent(): Promise<void> {
    if (!this.isActive) return;
    const track = this.activeTrack;
    if (!track || track.readyState === "ended") {
      this.handleTrackEnded();
      return;
    }
    try {
      const devices = await this.enumerateDevices();
      const audioDevices = devices.filter((device) => device.kind === "audioinput");
      if (audioDevices.length === 0) {
        this.handleTrackEnded();
        return;
      }
      const settings =
        typeof track.getSettings === "function" ? track.getSettings() : {};
      const activeId = settings.deviceId;
      if (
        activeId &&
        audioDevices.every((device) => !device.deviceId || device.deviceId !== activeId)
      ) {
        this.handleTrackEnded();
      }
    } catch {
      // Enumeration may be blocked before a device grant; not fatal.
    }
  }

  private handleTrackEnded(): void {
    if (!this.isActive) return;
    const error = new MicrophoneCaptureError(
      "device-disconnected",
      "The microphone was disconnected or stopped. Reconnect it and start the microphone again.",
    );
    void this.teardown(true);
    if (!this.errorReported) {
      this.reportError(error);
    }
  }

  public async pause(): Promise<void> {
    if (this._state !== "listening") return;
    try {
      const result = await this.api.pauseLiveSession({
        sessionId: this.options.sessionId,
      });
      if (!result.success) {
        throw new Error(result.error?.message ?? "Audio capture could not be paused.");
      }
      if (this.audioContext && typeof this.audioContext.suspend === "function") {
        try {
          await this.audioContext.suspend();
        } catch {
          // Main has already paused ingestion; suspension is best-effort.
        }
      }
      this.setState("paused");
    } catch (cause) {
      const error = describeMicrophoneError(cause);
      this.options.onError?.(error);
    }
  }

  public async resume(): Promise<void> {
    if (this._state !== "paused") return;
    try {
      if (this.audioContext && typeof this.audioContext.resume === "function") {
        try {
          await this.audioContext.resume();
        } catch {
          // Resuming main-side capture still allows an honest retry.
        }
      }
      const result = await this.api.resumeLiveSession({
        sessionId: this.options.sessionId,
      });
      if (!result.success) {
        throw new Error(result.error?.message ?? "Audio capture could not be resumed.");
      }
      this.setState("listening");
    } catch (cause) {
      const error = describeMicrophoneError(cause);
      this.options.onError?.(error);
    }
  }

  /**
   * Synchronizes local capture state with bridge lifecycle changes initiated
   * from another window (for example pausing or stopping the microphone from
   * the floating overlay). Does not call back into main, avoiding IPC loops.
   */
  public async applyRemoteState(state: {
    readonly isRunning: boolean;
    readonly isPaused: boolean;
  }): Promise<void> {
    if (!state.isRunning) {
      if (this._state === "listening" || this._state === "paused") {
        this.setState("stopping");
        await this.teardown(false);
        this.setState("stopped");
      }
      return;
    }
    if (state.isPaused) {
      if (this._state !== "listening") return;
      if (this.audioContext && typeof this.audioContext.suspend === "function") {
        try {
          await this.audioContext.suspend();
        } catch {
          // Main has already paused ingestion; suspension is best-effort.
        }
      }
      if (this._state === "listening") this.setState("paused");
      return;
    }
    if (this._state === "paused") {
      if (this.audioContext && typeof this.audioContext.resume === "function") {
        try {
          await this.audioContext.resume();
        } catch {
          // Main-side resume still allows an honest retry.
        }
      }
      if (this._state === "paused") this.setState("listening");
    }
  }

  public async stop(): Promise<void> {
    if (this._state === "idle" || this._state === "stopped" || this._state === "stopping") {
      return;
    }
    this.setState("stopping");
    await this.teardown(true);
    this.setState("stopped");
  }

  public async dispose(): Promise<void> {
    await this.teardown(false);
    this._state = "idle";
  }

  private cleanupAudioGraph(): void {
    try {
      if (this.processorNode) {
        this.processorNode.onaudioprocess = null;
        this.processorNode.disconnect();
      }
    } catch {
      /* best effort */
    }
    try {
      this.sourceNode?.disconnect();
    } catch {
      /* best effort */
    }
    try {
      this.gainNode?.disconnect();
    } catch {
      /* best effort */
    }
    try {
      if (this.activeTrack && this.trackEndedHandler) {
        this.activeTrack.removeEventListener("ended", this.trackEndedHandler);
      }
    } catch {
      /* best effort */
    }
    try {
      for (const track of this.stream?.getTracks() ?? []) {
        track.stop();
      }
    } catch {
      /* best effort */
    }
    try {
      if (this.unsubscribeDeviceChange) this.unsubscribeDeviceChange();
    } catch {
      /* best effort */
    }
    try {
      if (this.audioContext) {
        void this.audioContext.close?.();
      }
    } catch {
      /* best effort */
    }
    this.processorNode = null;
    this.sourceNode = null;
    this.gainNode = null;
    this.activeTrack = null;
    this.stream = null;
    this.audioContext = null;
    this.trackEndedHandler = null;
    this.unsubscribeDeviceChange = null;
  }

  private async teardown(stopRuntime: boolean): Promise<void> {
    this.runtimeStopRequested = true;
    this.cleanupAudioGraph();
    this.inFlightChunks = 0;
    if (stopRuntime && !this.errorReported) {
      try {
        await this.api.stopLiveSession({ sessionId: this.options.sessionId });
      } catch {
        // Stopping capture must not throw during cleanup; the UI reports that
        // final state could not be confirmed via its own state refresh.
      }
    }
    this.runtimeStopRequested = false;
  }
}
