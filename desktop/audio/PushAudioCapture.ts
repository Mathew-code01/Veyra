// ============================================================================
// FILE: desktop/audio/PushAudioCapture.ts
//
// PURPOSE:
// Main-process audio capture receiver for audio captured in the trusted
// renderer (where Web Media APIs are available).
//
// Electron main has no navigator.mediaDevices. The renderer obtains explicit
// microphone permission and pushes bounded PCM chunks over validated IPC; this
// adapter gives AudioCaptureLifecycle a navigator-free capture surface so the
// existing lifecycle/transcription bridge can consume those chunks.
//
// SECURITY:
// - Never accesses navigator / browser media APIs.
// - Chunks only enter through pushChunk() after lifecycle + IPC validation.
// - Raw audio is held transiently in memory and never persisted or returned
//   to the renderer.
// ============================================================================

import type {
  AudioCapture,
  AudioCaptureEvents,
  AudioChunk,
  AudioFormat,
  AudioCaptureOptions,
} from "../../core/audio/AudioCapture";

export class PushAudioCapture implements AudioCapture {
  private readonly format: AudioFormat;

  private readonly chunkListeners = new Set<(chunk: AudioChunk) => void>();

  private readonly errorListeners = new Set<(error: Error) => void>();

  private _isCapturing = false;

  private _isPaused = false;

  private _disposed = false;

  public constructor(options: AudioCaptureOptions = {}) {
    this.format = {
      sampleRate: options.sampleRate ?? 16_000,
      channels: options.channels ?? 1,
      sampleFormat: options.sampleFormat ?? "pcm_s16le",
      bitDepth: options.bitDepth ?? 16,
    };
  }

  public get isCapturing(): boolean {
    return this._isCapturing;
  }

  public get isPaused(): boolean {
    return this._isPaused;
  }

  public getFormat(): AudioFormat {
    return this.format;
  }

  public async start(events: AudioCaptureEvents = {}): Promise<void> {
    if (this._disposed) {
      throw new Error("PushAudioCapture has been disposed.");
    }
    if (this._isCapturing) {
      throw new Error("Audio capture is already running.");
    }

    this._isCapturing = true;
    this._isPaused = false;

    if (events.onChunk) {
      this.chunkListeners.add(events.onChunk);
    }
    if (events.onError) {
      this.errorListeners.add(events.onError);
    }

    events.onStarted?.();
  }

  public async stop(): Promise<void> {
    if (this._disposed || !this._isCapturing) {
      return;
    }
    this._isCapturing = false;
    this._isPaused = false;
  }

  public async pause(): Promise<void> {
    if (this._disposed) {
      throw new Error("PushAudioCapture has been disposed.");
    }
    if (!this._isCapturing) {
      throw new Error("Cannot pause audio capture before it has started.");
    }
    this._isPaused = true;
  }

  public async resume(): Promise<void> {
    if (this._disposed) {
      throw new Error("PushAudioCapture has been disposed.");
    }
    if (!this._isCapturing) {
      throw new Error("Cannot resume audio capture before it has started.");
    }
    this._isPaused = false;
  }

  /**
   * Accept one validated chunk from IPC. Returns false when capture is not
   * running or is paused so callers can report the chunk as not accepted
   * instead of silently transcribing paused audio.
   */
  public pushChunk(chunk: AudioChunk): boolean {
    if (this._disposed || !this._isCapturing || this._isPaused) {
      return false;
    }

    for (const listener of this.chunkListeners) {
      try {
        listener(chunk);
      } catch {
        // Listener failures must never break capture.
      }
    }
    return true;
  }

  public fail(error: Error): void {
    for (const listener of this.errorListeners) {
      try {
        listener(error);
      } catch {
        // Listener failures must never break error reporting.
      }
    }
  }

  public onChunk(listener: (chunk: AudioChunk) => void): () => void {
    if (this._disposed) {
      throw new Error("PushAudioCapture has been disposed.");
    }
    this.chunkListeners.add(listener);
    return () => {
      this.chunkListeners.delete(listener);
    };
  }

  public onError(listener: (error: Error) => void): () => void {
    if (this._disposed) {
      throw new Error("PushAudioCapture has been disposed.");
    }
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  public async dispose(): Promise<void> {
    if (this._disposed) return;
    this._isCapturing = false;
    this._isPaused = false;
    this.chunkListeners.clear();
    this.errorListeners.clear();
    this._disposed = true;
  }
}
