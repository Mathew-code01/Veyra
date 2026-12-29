// ============================================================================
// FILE: desktop/audio/AudioTranscriptionBridge.ts
// PURPOSE:
// Bridge from live audio capture to the unified interview runtime.
//
// FLOW:
//
//   Renderer microphone capture (explicit permission, bounded PCM chunks)
//       ↓ validated IPC / PushAudioCapture
//   Transcription adapter (local Whisper or consent-gated cloud BYOK)
//       ↓
//   Live transcript segmenter (bounded, deduplicated, timestamped)
//       ↓
//   UnifiedInterviewRuntime.processQuestion(source: "voice_transcript")
//       ↓
//   Live interview intelligence (guidance)
//
// SECURITY:
// - Raw audio is never persisted, logged, or returned to the renderer.
// - Only finalized transcript text is submitted to the runtime.
// - Transcription consent is checked before any audio is sent to a provider
//   that requires it.
// - The capture lifecycle and transcription adapter are injected so the
//   bridge can be tested without physical microphone hardware.
// ============================================================================

import type { AudioChunk } from "../../core/audio/AudioCapture";
import type { TranscriptionAdapter } from "../../core/audio/TranscriptionAdapter";
import type {
  FinalizedTranscriptSegment,
} from "../../core/audio/LiveTranscriptSegmenter";
import type { InterviewRuntimeResponse } from "../../core/interview/runtime/UnifiedInterviewRuntime";

import { AudioCaptureLifecycle } from "./AudioCaptureLifecycle";
import { LiveTranscriptSegmenter } from "../../core/audio/LiveTranscriptSegmenter";

// ============================================================================
// TYPES
// ============================================================================

/**
 * Narrow runtime surface used by the bridge.
 *
 * `UnifiedInterviewRuntime` satisfies this interface. Tests may inject a
 * lighter fake instead of a full SQLite-backed runtime.
 */
export interface InterviewRuntimeLike {
  processQuestion(input: {
    readonly sessionId: string;
    readonly text: string;
    readonly source: string;
    readonly generateAI?: boolean;
  }): Promise<InterviewRuntimeResponse>;
}

export interface AudioTranscriptionBridgeOptions {
  readonly runtime: InterviewRuntimeLike;

  readonly captureLifecycle: AudioCaptureLifecycle;

  readonly transcriptionAdapter: TranscriptionAdapter;

  /**
   * Runtime session id that transcript segments are submitted under.
   * Created externally (e.g. via RUNTIME_CREATE_SESSION) before start.
   */
  readonly sessionId: string;

  /**
   * Whether external-processing consent has been granted for the adapter.
   */
  readonly consentGiven: boolean;
}

export interface AudioTranscriptionBridgeState {
  readonly sessionId: string;
  readonly isRunning: boolean;
  readonly permission: AudioCaptureLifecycle["permission"];
  readonly isCapturing: boolean;
  readonly isPaused: boolean;
  readonly provider: string;
  readonly providerType: "mock" | "real";
}

export interface AudioTranscriptEventPayload {
  readonly type: "transcript";
  readonly sessionId: string;
  readonly segment: FinalizedTranscriptSegment;
  readonly result?: InterviewRuntimeResponse;
}

export interface AudioStateEventPayload {
  readonly type: "state";
  readonly sessionId: string;
  readonly state: AudioTranscriptionBridgeState;
}

export interface AudioErrorEventPayload {
  readonly type: "error";
  readonly sessionId: string;
  readonly message: string;
}

export type AudioRuntimeBridgeEvent =
  | AudioTranscriptEventPayload
  | AudioStateEventPayload
  | AudioErrorEventPayload;

export interface AudioIngestResult {
  readonly accepted: boolean;
  readonly reason?: "not_running" | "paused";
  readonly queued?: boolean;
}

// ============================================================================
// BRIDGE
// ============================================================================

export class AudioTranscriptionBridge {
  private readonly runtime: InterviewRuntimeLike;

  private readonly captureLifecycle: AudioCaptureLifecycle;

  private readonly transcriptionAdapter: TranscriptionAdapter;

  private readonly sessionId: string;

  private readonly consentGiven: boolean;

  private readonly segmenter: LiveTranscriptSegmenter;

  private _isRunning = false;

  private readonly errorListeners = new Set<(error: Error) => void>();

  private readonly eventListeners = new Set<(event: AudioRuntimeBridgeEvent) => void>();

  private processingChunk = false;

  private pendingChunk: AudioChunk | null = null;

  private readonly unsubscribeCapture: (() => void)[] = [];

  public constructor(options: AudioTranscriptionBridgeOptions) {
    this.runtime = options.runtime;
    this.captureLifecycle = options.captureLifecycle;
    this.transcriptionAdapter = options.transcriptionAdapter;
    this.sessionId = options.sessionId;
    this.consentGiven = options.consentGiven;
    this.segmenter = new LiveTranscriptSegmenter({
      sessionStartedAt: Date.now(),
    });

    // Subscribe exactly once per bridge. Registering in start() leaked a
    // listener on every start/retry and duplicated transcription work.
    this.unsubscribeCapture.push(
      this.captureLifecycle.onChunk((chunk) => {
        if (!this._isRunning) return;
        void this.enqueueChunk(chunk);
      }),
      this.captureLifecycle.onError((error) => {
        this.emitError(error);
      }),
    );
    if (typeof this.captureLifecycle.onStateChange === "function") {
      this.unsubscribeCapture.push(
        this.captureLifecycle.onStateChange(() => {
          this.emitState();
        }),
      );
    }
  }

  public get sessionIdReadonly(): string {
    return this.sessionId;
  }

  public get isRunning(): boolean {
    return this._isRunning;
  }

  public get state(): AudioTranscriptionBridgeState {
    return {
      sessionId: this.sessionId,
      isRunning: this._isRunning,
      permission: this.captureLifecycle.permission,
      isCapturing: this.captureLifecycle.isCapturing,
      isPaused: this.captureLifecycle.isPaused,
      provider: this.transcriptionAdapter.name ?? "unknown",
      providerType: this.transcriptionAdapter.providerType === "real" ? "real" : "mock",
    };
  }

  public onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => { this.errorListeners.delete(listener); };
  }

  public onEvent(listener: (event: AudioRuntimeBridgeEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => { this.eventListeners.delete(listener); };
  }

  /**
   * Start transcript processing.
   *
   * `permissionGranted` is set by the IPC layer only after the renderer
   * reports a successful explicit getUserMedia grant AND the OS does not
   * report denied. Tests/injected lifecycles may already have permission.
   */
  public async start(options: { readonly permissionGranted?: boolean } = {}): Promise<void> {
    if (this._isRunning) {
      return;
    }

    if (
      options.permissionGranted === true &&
      this.captureLifecycle.permission !== "granted" &&
      this.captureLifecycle.permission !== "denied"
    ) {
      this.captureLifecycle.grantPermission();
    }

    // Consent is required before any audio is sent to a consent-gated provider.
    if (this.transcriptionAdapter.requireConsent() && !this.consentGiven) {
      throw new Error(
        "Transcription consent is required before starting the audio-to-runtime bridge.",
      );
    }

    await this.captureLifecycle.start();

    this._isRunning = true;
    this.emitState();
  }

  /**
   * Accept a chunk pushed from validated IPC. Chunks are processed one at a
   * time; if transcription is slower than the capture cadence, only the most
   * recent pending chunk is retained so memory stays bounded.
   */
  public async ingestChunk(chunk: AudioChunk): Promise<AudioIngestResult> {
    if (!this._isRunning) {
      return { accepted: false, reason: "not_running" };
    }
    if (this.captureLifecycle.isPaused) {
      return { accepted: false, reason: "paused" };
    }

    if (this.processingChunk) {
      this.pendingChunk = chunk;
      return { accepted: true, queued: true };
    }

    await this.runChunk(chunk);
    return { accepted: true };
  }

  public async pause(): Promise<void> {
    if (!this._isRunning) return;
    await this.captureLifecycle.pause();
    this.pendingChunk = null;
    this.emitState();
  }

  public async resume(): Promise<void> {
    if (!this._isRunning) return;
    await this.captureLifecycle.resume();
    this.emitState();
  }

  public async stop(): Promise<void> {
    if (!this._isRunning) {
      return;
    }
    this._isRunning = false;
    this.pendingChunk = null;
    await this.captureLifecycle.stop();
    this.emitState();
  }

  public async dispose(): Promise<void> {
    this._isRunning = false;
    this.pendingChunk = null;
    for (const unsubscribe of this.unsubscribeCapture) {
      try { unsubscribe(); } catch { /* listener cleanup must not break dispose. */ }
    }
    await this.captureLifecycle.dispose();
    this.emitState();
  }

  // ==========================================================================
  // CHANNEL: capture chunk -> transcription -> segment -> runtime question
  // ==========================================================================

  private async enqueueChunk(chunk: AudioChunk): Promise<void> {
    if (!this._isRunning) return;
    if (this.processingChunk) {
      this.pendingChunk = chunk;
      return;
    }
    await this.runChunk(chunk);
  }

  private async runChunk(chunk: AudioChunk): Promise<void> {
    this.processingChunk = true;
    try {
      await this.handleChunk(chunk);
      while (this.pendingChunk && this._isRunning) {
        if (this.captureLifecycle.isPaused) {
          this.pendingChunk = null;
          break;
        }
        const next = this.pendingChunk;
        this.pendingChunk = null;
        await this.handleChunk(next);
      }
    } finally {
      this.processingChunk = false;
    }
  }

  private async handleChunk(chunk: AudioChunk): Promise<void> {
    if (!this._isRunning) {
      return;
    }

    try {
      const result = await this.transcriptionAdapter.transcribe(
        {
          audio: chunk.data,
          mimeType: "audio/wav",
          format: {
            sampleRate: chunk.format.sampleRate,
            channels: chunk.format.channels,
            sampleFormat: chunk.format.sampleFormat,
            bitDepth: chunk.format.bitDepth,
          },
          timestamp: chunk.timestamp,
        },
        this.consentGiven,
      );

      this.segmenter.addFinal(
        result,
        chunk.timestamp,
        chunk.timestamp + chunk.durationMs,
      );

      for (const segment of this.segmenter.takeFinalEntries()) {
        if (!segment.text.trim()) {
          continue;
        }

        if (!this._isRunning) {
          break;
        }

        const response = await this.runtime.processQuestion({
          sessionId: this.sessionId,
          text: segment.text,
          source: "voice_transcript",
          generateAI: false,
        });

        this.emitEvent({
          type: "transcript",
          sessionId: this.sessionId,
          segment,
          result: response,
        });
      }
    } catch (error) {
      const normalized =
        error instanceof Error ? error : new Error(String(error));
      this.emitError(normalized);
    }
  }

  private emitError(error: Error): void {
    for (const listener of this.errorListeners) {
      try {
        listener(error);
      } catch {
        /* error listeners must not break the bridge. */
      }
    }
    this.emitEvent({
      type: "error",
      sessionId: this.sessionId,
      message: error.message,
    });
  }

  private emitState(): void {
    const state = this.state;
    this.emitEvent({ type: "state", sessionId: this.sessionId, state });
  }

  private emitEvent(event: AudioRuntimeBridgeEvent): void {
    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch {
        /* event listeners must not break the bridge. */
      }
    }
  }
}
