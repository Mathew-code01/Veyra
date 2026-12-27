// Relative path: desktop/preload/types.ts

/**
 * Veyra Preload API Types
 *
 * Renderer-safe contracts for the Electron preload layer.
 *
 * SECURITY:
 * - No Node.js APIs are exposed.
 * - No Electron internals are exposed.
 * - ipcRenderer is never part of the public renderer API.
 * - Core services remain inside Electron main.
 */

import type {
  HardwareModelPlanResponse,
  HardwareSnapshotResponse,
  HardwareAssessmentResponse,
  ModelInstallProgress,
} from "../../shared/types/hardware";

import type {
  AppAccessSnapshot,
  OnboardingRecord,
} from "../../shared/onboarding/state";

import type {
  AIProviderStatusRequest,
  AIProviderStatusResult,
  AIGenerateRequest,
  AIGenerateResult,
} from "../../shared/contracts/ai.contract";

import type { InterviewGuidanceRequest } from "../ipc/interview.ipc";

import type {
  DocumentImportRequest,
  DocumentImportResult,
  DocumentReadRequest,
  DocumentDeleteRequest,
  DocumentPickRequest,
  DocumentPickerIpcResult,
  DocumentListItem,
} from "../ipc/document.ipc";

import type {
  MemorySearchRequest,
  MemoryListRequest,
  MemoryCreateRequest,
  MemoryUpdateRequest,
  MemoryDeleteRequest,
} from "../ipc/memory.ipc";

import type {
  CandidateProfileRequest,
  CandidateProfileSaveRequest,
  CandidateRecordRequest,
  CandidateRecordSaveRequest,
} from "../ipc/candidate.ipc";

import type {
  CandidateExperience,
  CandidateProfile,
  CandidateProject,
  CandidateSkill,
  CandidateStory,
} from "../../core/candidate/contracts/CandidateTypes";

import type {
  WorkspaceProfileCreateRequest,
  WorkspaceProfileSelectionRequest,
  WorkspaceProfileSummary,
} from "../ipc/workspace-profile.ipc";

import type {
  ProvidersGetStatusResult,
  ProvidersSaveCredentialRequest,
  ProvidersSaveCredentialResult,
  ProvidersDeleteCredentialResult,
  ProvidersVerifyCredentialRequest,
  ProvidersVerifyCredentialResult,
  ProvidersListModelsRequest,
  ProvidersListModelsResult,
  ProvidersSetPreferredModelRequest,
  ProvidersSetExecutionModeRequest,
} from "../ipc/providers.ipc";

import type {
  AudioListDevicesRequest,
  AudioListDevicesResponse,
  AudioListDevicesResult,
  AudioPermissionRequest,
  AudioPermissionResponse,
  AudioPermissionResult,
  AudioSessionStartRequest,
  AudioSessionStartResponse,
  AudioSessionStartResult,
  AudioSessionStopRequest,
  AudioSessionStopResponse,
  AudioSessionStopResult,
  AudioSessionStateRequest,
  AudioSessionStateResponse,
  AudioSessionStateResult,
  AudioTranscriptStateRequest,
  AudioTranscriptStateResponse,
  AudioTranscriptStateResult,
  AudioMetricsRequest,
  AudioMetricsResponse,
  AudioMetricsResult,
} from "../../shared/contracts/audio.contract";

import type {
  AudioRuntimeBridgeEvent,
  AudioRuntimeChunkRequest,
  AudioRuntimeIpcResult,
  AudioTranscriptionBridgeState,
  AudioIngestResult,
} from "../ipc/audio-runtime.ipc";

import type {
  CaptureSourceInfo,
  ScreenCaptureEvent,
  ScreenCaptureState,
  ScreenCaptureStats,
  ScreenPermissionState,
} from "../ipc/capture.ipc";

import type {
  InterviewAnalysisResult,
  InterviewTaskResult,
  InterviewExecuteAIResult,
  InterviewDomainClassifyResult,
  InterviewQuestionUnderstandResult,
  InterviewPlanAnswerResult,
  InterviewEvaluateAnswerResult,
  InterviewCommunicationFeedbackResult,
  InterviewFollowUpResult,
} from "../../shared/contracts/interview.contract";

import type {
  UpdaterActionResult,
  UpdaterCheckResult,
  UpdaterStatus,
  UpdateChannel,
} from "../../shared/types/updater";

import type { OperatingSystem } from "../../shared/types/permissions";

import type {
  InterviewAnalysisRequest,
  InterviewTaskRequest,
  InterviewDomain,
  QuestionUnderstanding,
  ResponseMode,
} from "../../shared/types/interviews";

/**
 * Result returned by window-management operations.
 */
export interface WindowOperationResult {
  readonly success: boolean;
  readonly reason?: string;
  readonly maximized?: boolean;
}

export interface VeyraWorkspaceProfileApi {
  list(): Promise<{
    readonly success: boolean;
    readonly data?: {
      readonly profiles: readonly WorkspaceProfileSummary[];
      readonly activeProfileId?: string;
    };
    readonly error?: Error;
  }>;
  activate(request: WorkspaceProfileSelectionRequest): Promise<{
    readonly success: boolean;
    readonly data?: { readonly profileId: string };
    readonly error?: Error;
  }>;
  create(request: WorkspaceProfileCreateRequest): Promise<{
    readonly success: boolean;
    readonly data?: { readonly profileId: string };
    readonly error?: Error;
  }>;
}

/**
 * Hardware API exposed to the renderer.
 */
export interface VeyraHardwareApi {
  /**
   * Returns the cached hardware profile when available.
   */
  getProfile(
    options?: {
      readonly forceRefresh?: boolean;
    },
  ): Promise<HardwareSnapshotResponse>;

  /**
   * Forces a fresh hardware scan.
   */
  refreshProfile(): Promise<HardwareSnapshotResponse>;

  /**
   * Returns the hardware-aware model selection plan.
   */
  getModelPlan(
    options?: {
      readonly forceRefresh?: boolean;
    },
  ): Promise<HardwareModelPlanResponse>;
  getAssessment(options?: { readonly forceRefresh?: boolean }): Promise<HardwareAssessmentResponse>;
  installModel(modelId: string): Promise<{ readonly installed: boolean }>;
  uninstallModel(modelId: string): Promise<{ readonly removed: boolean }>;
  cancelInstall(modelId: string): Promise<{ readonly cancelled: boolean }>;
  onInstallProgress(callback: (progress: ModelInstallProgress) => void): () => void;
}

/**
 * Application information API.
 */
export interface VeyraAppApi {
  getVersion(): Promise<string>;

  getPlatform(): Promise<NodeJS.Platform>;

  getEnvironment(): Promise<
    "development" | "production"
  >;

  getPlatformDetails(): Promise<{
    readonly success: boolean;
    readonly data?: {
      readonly os: string;
      readonly osVersion: string;
      readonly screenCaptureSupported: boolean;
      readonly accessibilitySupported: boolean;
    };
    readonly error?: string;
  }>;

  getNotificationPermission(): Promise<{
    readonly granted: boolean;
    readonly state: "granted" | "denied" | "default";
  }>;

  requestNotificationPermission(): Promise<{
    readonly success: boolean;
    readonly data?: { readonly state: "granted" | "denied" | "default" };
    readonly error?: string;
  }>;

  testNotification(): Promise<{ readonly success: boolean; readonly error?: string }>;

  /** Authoritative main-process setup state and local capability facts. */
  getAccess(): Promise<AppAccessSnapshot>;

  /** Durable onboarding progress stored by the main process. */
  readonly onboarding: {
    get(): Promise<{ readonly record: OnboardingRecord | null }>;
    save(record: OnboardingRecord): Promise<{ readonly record: OnboardingRecord }>;
  };
}

/**
 * Window management API.
 */
export interface VeyraWindowApi {
  minimize(): Promise<WindowOperationResult>;

  maximize(): Promise<WindowOperationResult>;

  close(): Promise<WindowOperationResult>;

  isMaximized(): Promise<boolean>;

  isAvailable(): Promise<boolean>;
}

/**
 * Overlay window management API.
 *
 * The overlay is a transparent, frameless, always-on-top floating window that
 * renders interview guidance on top of the user's application. All window
 * operations go through IPC; the renderer never touches Electron internals.
 */
export interface VeyraOverlayApi {
  show(request?: { readonly sessionId?: string }): Promise<{ readonly success: boolean; readonly error?: Error }>;

  hide(): Promise<{ readonly success: boolean; readonly error?: Error }>;

  toggle(): Promise<{
    readonly success: boolean;
    readonly data?: { readonly visible: boolean; readonly opacity: number; readonly alwaysOnTop: boolean };
    readonly error?: Error;
  }>;

  getState(): Promise<{
    readonly success: boolean;
    readonly data?: {
      readonly visible: boolean;
      readonly opacity: number;
      readonly alwaysOnTop: boolean;
      readonly x?: number;
      readonly y?: number;
      readonly width?: number;
      readonly height?: number;
    };
    readonly error?: Error;
  }>;

  /** Import text the user explicitly copied from another application. */
  pasteSelection(): Promise<{
    readonly success: boolean;
    readonly data?: { readonly text: string };
    readonly error?: string;
  }>;

  setOpacity(opacity: number): Promise<{ readonly success: boolean; readonly error?: Error }>;

  setAlwaysOnTop(alwaysOnTop: boolean): Promise<{ readonly success: boolean; readonly error?: Error }>;

  setPosition(x: number, y: number): Promise<{ readonly success: boolean; readonly error?: Error }>;

  setSize(width: number, height: number): Promise<{ readonly success: boolean; readonly error?: Error }>;
}

/**
 * AI API exposed to the renderer.
 */
export interface VeyraAiApi {
  /**
   * Request non-streaming AI generation through a registered provider.
   *
   * Returns an explicit Result so the renderer can handle provider
   * unavailability and validation failures.
   */
  generate(
    request: AIGenerateRequest,
  ): Promise<AIGenerateResult>;

  /**
   * Returns health/status information for every registered AI provider.
   */
  providerStatus(
    request?: AIProviderStatusRequest,
  ): Promise<AIProviderStatusResult>;
}

/**
 * Interview API exposed to the renderer.
 */
export interface VeyraInterviewApi {
  /**
   * Runs deterministic interview analysis and returns the InterviewAnalysis
   * with optional candidate/context enrichment.
   */
  analyze(
    request: Omit<InterviewAnalysisRequest, "signal">,
  ): Promise<InterviewAnalysisResult>;

  /**
   * Detects the concrete interview task represented by the conversation.
   */
  detectTask(
    request: Omit<InterviewTaskRequest, "signal">,
  ): Promise<InterviewTaskResult>;

  /**
   * Executes the complete interview orchestration path (analysis, candidate,
   * context, prompt construction, AI execution) and returns an executed
   * interview response.
   */
  guidance(
    request: InterviewGuidanceRequest,
  ): Promise<InterviewExecuteAIResult>;

  /**
   * Classifies the professional domain (e.g. software, data, finance, healthcare, HR).
   */
  classifyDomain(
    question: string,
  ): Promise<InterviewDomainClassifyResult>;

  /**
   * Performs deep question understanding (intent, archetype, competencies, requirements).
   */
  understandQuestion(
    question: string,
    evidenceTexts?: readonly string[],
  ): Promise<InterviewQuestionUnderstandResult>;

  /**
   * Constructs an answer planning framework (STAR, STAR-L, PREP, TET, PASR, etc.).
   */
  planAnswer(
    understanding: QuestionUnderstanding,
    domain: InterviewDomain,
    responseMode?: ResponseMode,
  ): Promise<InterviewPlanAnswerResult>;

  /**
   * Evaluates candidate answer quality across 11 key dimensions.
   */
  evaluateAnswer(options: {
    readonly answerText: string;
    readonly questionUnderstanding: QuestionUnderstanding;
    readonly domain: InterviewDomain;
    readonly targetRole?: string;
  }): Promise<InterviewEvaluateAnswerResult>;

  /**
   * Analyzes speech/text for grammar, filler words, awkward phrasing, and tone.
   */
  communicationFeedback(
    text: string,
  ): Promise<InterviewCommunicationFeedbackResult>;

  /**
   * Generates grounded interviewer follow-up questions.
   */
  generateFollowUps(
    previousAnswer: string,
    understanding: QuestionUnderstanding,
    domain: InterviewDomain,
  ): Promise<InterviewFollowUpResult>;
}

/**
 * Document API exposed to the renderer.
 */
export interface VeyraDocumentApi {
  /**
   * Open an authorized file picker and return opaque file handles.
   *
   * The renderer never receives direct filesystem access.
   */
  pick(
    request?: DocumentPickRequest,
  ): Promise<{
    readonly success: boolean;

    readonly data?: DocumentPickerIpcResult;

    readonly error?: Error;
  }>;

  /**
   * Import a document through the full ingestion pipeline.
   *
   * Returns validation, classification, processing status, and optional
   * AI analysis / candidate evidence results.
   */
  import(
    request: DocumentImportRequest,
  ): Promise<{
    readonly success: boolean;

    readonly data?: DocumentImportResult;

    readonly error?: Error;
  }>;

  /**
   * Return the stored processed document by ID.
   */
  read(
    request: DocumentReadRequest,
  ): Promise<{
    readonly success: boolean;

    readonly data?: import("../../core/documents/DocumentTypes").ProcessedDocument;

    readonly error?: Error;
  }>;

  /**
   * Delete a stored document and its derived data.
   */
  delete(
    request: DocumentDeleteRequest,
  ): Promise<{
    readonly success: boolean;

    readonly error?: Error;
  }>;

  /**
   * List all stored processed documents.
   */
  list(): Promise<{
    readonly success: boolean;

    readonly data?: readonly DocumentListItem[];

    readonly error?: Error;
  }>;
}

/**
 * Memory API exposed to the renderer.
 *
 * Every operation is scoped to profileId to enforce profile isolation in
 * the main process.
 */
export interface VeyraMemoryApi {
  /**
   * Keyword/filtered search over persistent memory (profile-scoped).
   */
  search(
    request: MemorySearchRequest,
  ): Promise<{
    readonly success: boolean;

    readonly data?: readonly unknown[];

    readonly error?: Error;
  }>;

  /**
   * List memory records for a profile.
   */
  list(
    request: MemoryListRequest,
  ): Promise<{
    readonly success: boolean;

    readonly data?: readonly unknown[];

    readonly error?: Error;
  }>;

  /**
   * Create a durable memory record scoped to profileId.
   */
  create(
    request: MemoryCreateRequest,
  ): Promise<{
    readonly success: boolean;

    readonly data?: { readonly memoryId: string };

    readonly error?: Error;
  }>;

  /**
   * Update a memory record scoped to profileId.
   */
  update(
    request: MemoryUpdateRequest,
  ): Promise<{
    readonly success: boolean;

    readonly error?: Error;
  }>;

  /**
   * Soft-delete a memory record scoped to profileId.
   */
  delete(
    request: MemoryDeleteRequest,
  ): Promise<{
    readonly success: boolean;

    readonly error?: Error;
  }>;
}

/**
 * Provider settings (BYOK) API exposed to the renderer.
 *
 * No raw API key ever crosses this boundary: credentials are written,
 * verified, and deleted in the main process. The renderer receives only
 * status, masked values, model lists, and operation results.
 */
export interface VeyraProvidersApi {
  /**
   * Returns the execution mode and per-provider status (configured/masked
   * key, preferred model, models) for the active profile.
   */
  getStatus(): Promise<{
    readonly success: boolean;
    readonly data?: ProvidersGetStatusResult;
    readonly error?: Error;
  }>;

  /**
   * Securely stores a BYOK API key for a provider. The raw secret is
   * encrypted with OS-backed storage; only status is returned.
   */
  saveCredential(
    request: ProvidersSaveCredentialRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: ProvidersSaveCredentialResult;
    readonly error?: Error;
  }>;

  /**
   * Deletes a stored BYOK credential for a provider.
   */
  deleteCredential(
    request: { readonly providerId: string },
  ): Promise<{
    readonly success: boolean;
    readonly data?: ProvidersDeleteCredentialResult;
    readonly error?: Error;
  }>;

  /**
   * Verifies a stored credential with a provider health check only. No
   * generation/inference request is issued, so no inference quota is
   * consumed.
   */
  verifyCredential(
    request: ProvidersVerifyCredentialRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: ProvidersVerifyCredentialResult;
    readonly error?: Error;
  }>;

  /**
   * Returns the available models for a provider.
   */
  listModels(
    request: ProvidersListModelsRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: ProvidersListModelsResult;
    readonly error?: Error;
  }>;

  /**
   * Sets the user's preferred model for a provider.
   */
  setPreferredModel(
    request: ProvidersSetPreferredModelRequest,
  ): Promise<{ readonly success: boolean; readonly error?: Error }>;

  /**
   * Sets the AI execution mode (local-only / cloud-only / hybrid).
   */
  setExecutionMode(
    request: ProvidersSetExecutionModeRequest,
  ): Promise<{ readonly success: boolean; readonly error?: Error }>;
}

/**
 * Complete renderer-facing Veyra API.
 */
export interface VeyraDesktopAPI {
  readonly app: VeyraAppApi;

  readonly window: VeyraWindowApi;

  readonly overlay: VeyraOverlayApi;

  readonly hardware: VeyraHardwareApi;

  readonly ai: VeyraAiApi;

  readonly interview: VeyraInterviewApi;

  readonly document: VeyraDocumentApi;

  readonly memory: VeyraMemoryApi;

  readonly candidate: VeyraCandidateApi;

  readonly workspaceProfiles: VeyraWorkspaceProfileApi;

  readonly providers: VeyraProvidersApi;

    readonly audio: VeyraAudioApi;
    readonly audioRuntime: VeyraAudioRuntimeApi;

  readonly capture: VeyraCaptureApi;

  readonly practice: VeyraPracticeApi;

  readonly runtime: VeyraRuntimeApi;

  readonly platform: VeyraPlatformApi;

  readonly updater: VeyraUpdaterApi;

  readonly diagnostics: VeyraDiagnosticsApi;
}

/**
 * Local-only diagnostics and support bundle.
 *
 * Reports contain redacted startup timings, database health and environment
 * facts. They never include documents, interview content, passwords or tokens.
 */
export interface VeyraDiagnosticsApi {
  getReport(): Promise<{
    readonly text: string;
    readonly directory: string;
    readonly version: string;
    readonly startedAt: string;
    readonly outcome: "running" | "ready" | "failed";
  }>;

  saveBundle(): Promise<{ readonly saved: boolean; readonly path?: string }>;

  openFolder(): Promise<{ readonly opened: boolean }>;
}

export interface VeyraPlatformApi {
  getState(): Promise<{ authenticated: boolean; secureStorageAvailable: boolean; user?: { id: string; email: string; emailConfirmed: boolean }; deviceId?: string }>;
  signIn(request: { email: string; password: string }): Promise<{ authenticated: boolean; user: { id: string; email: string; emailConfirmed: boolean }; deviceId?: string }>;
  signOut(): Promise<{ authenticated: false }>;
  registerDevice(): Promise<{ deviceId: string }>;
  browserSignIn(): Promise<{ authenticated: true; user: { id: string; email: string; emailConfirmed: boolean }; deviceId?: string }>;
  cancelBrowserSignIn(): Promise<{ cancelled: boolean }>;
  updateProfile(profile: { displayName?: string; locale?: string }): Promise<unknown>;
  setAiModes(modes: { subscription: boolean; credits: boolean; byok: boolean; local: boolean }): Promise<{ ok: boolean; modes?: { subscription: boolean; credits: boolean; byok: boolean; local: boolean } }>;
  openWebsite(destination: "account" | "billing" | "devices"): Promise<{ opened: boolean }>;
  refreshAccount(): Promise<{
    user: { id: string; email: string; emailConfirmed: boolean };
    profile: Record<string, unknown>;
    devices: Array<Record<string, unknown>>;
    currentDevice: Record<string, unknown> | null;
    entitlements: Array<{ capability: string; entitled: boolean; reason?: string; expiresAt?: string }>;
    subscription: {
      id?: string;
      status?: string;
      planName?: string;
      billingInterval?: string;
      currentPeriodStart?: string;
      currentPeriodEnd?: string;
      cancelAtPeriodEnd?: boolean;
      plan?: { name?: string };
    } | null;
    subscriptionTier: string | null;
    credits: { balanceCents: number; currency: string } | null;
    usage: Array<Record<string, unknown>>;
    allowance: {
      entitled: boolean;
      reason: string | null;
      limitCents: number | null;
      usedCents: number;
      remainingCents: number | null;
      percentUsed: number | null;
      periodStart: string | null;
      periodEnd: string | null;
    } | null;
    usageState: {
      includedSeconds?: number | null;
      usedSeconds?: number;
      remainingSeconds?: number | null;
      sessionsCount?: number;
      periodStart?: string | null;
      periodEnd?: string | null;
    } | null;
    aiModes: { subscription: boolean; credits: boolean; byok: boolean; local: boolean } | null;
    providerCredentialMetadata: Array<Record<string, unknown>>;
    billingCountry: string | null;
    billingCurrency: string | null;
    sessionExpiresAt: string;
    authorization: "authorized" | "revoked" | "pending" | "not_registered";
  }>;
}

/**
 * Updater API exposed to the renderer.
 */
export interface VeyraUpdaterApi {
  checkForUpdates(force?: boolean): Promise<UpdaterCheckResult>;
  downloadUpdate(version?: string): Promise<UpdaterActionResult>;
  installUpdate(restartNow?: boolean): Promise<UpdaterActionResult>;
  getStatus(): Promise<UpdaterStatus>;
  setChannel(channel: UpdateChannel): Promise<{ readonly success: boolean; readonly error?: string }>;
  setAutoCheck(enabled: boolean): Promise<{ readonly success: boolean; readonly error?: string }>;
  openReleases(): Promise<UpdaterActionResult>;
  onProgress(callback: (progress: { readonly percent: number; readonly bytesDownloaded: number; readonly totalBytes: number; readonly speedBytesPerSecond: number; readonly phase: "downloading" | "verifying" | "installing" }) => void): () => void;
  onStateChange(callback: (status: UpdaterStatus) => void): () => void;
}

/**
 * Audio API exposed to the renderer.
 *
 * All operations are scoped to audio sessions. The renderer never
 * receives raw audio buffers or direct microphone access.
 */
export interface VeyraAudioApi {
  /**
   * Returns available audio input devices.
   */
  listDevices(
    request?: AudioListDevicesRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioListDevicesResponse;
    readonly error?: Error;
  }>;

  /**
   * Returns the current microphone permission state.
   */
  permissionStatus(
    request?: AudioPermissionRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioPermissionResponse;
    readonly error?: Error;
  }>;

  /**
   * Requests microphone permission.
   */
  requestPermission(
    request?: AudioPermissionRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioPermissionResponse;
    readonly error?: Error;
  }>;

  /**
   * Starts an audio capture session.
   */
  startSession(
    request: AudioSessionStartRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioSessionStartResponse;
    readonly error?: Error;
  }>;

  /**
   * Stops an audio capture session.
   */
  stopSession(
    request: AudioSessionStopRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioSessionStopResponse;
    readonly error?: Error;
  }>;

  /**
   * Returns the current state of an audio session.
   */
  sessionState(
    request: AudioSessionStateRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioSessionStateResponse;
    readonly error?: Error;
  }>;

  /**
   * Returns the transcript state for an audio session.
   */
  transcriptState(
    request: AudioTranscriptStateRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioTranscriptStateResponse;
    readonly error?: Error;
  }>;

  /**
   * Returns audio metrics for a session.
   */
  metrics(
    request: AudioMetricsRequest,
  ): Promise<{
    readonly success: boolean;
    readonly data?: AudioMetricsResponse;
    readonly error?: Error;
  }>;
}

export interface VeyraCaptureSessionInfo {
  readonly sessionId: string;
  readonly sourceId: string;
  readonly runtimeSessionId?: string;
  readonly active: boolean;
  readonly paused: boolean;
  readonly sampling: boolean;
  readonly startedAt: string;
  readonly stoppedAt?: string;
  readonly lastFrameAt?: string | null;
  readonly state?: ScreenCaptureState;
  readonly stats?: ScreenCaptureStats;
}

/**
 * Main-process screen/window capture + local OCR.
 *
 * Capture starts only after an explicit permission request and explicit source
 * selection. Raw frames stay in the main process; the renderer receives only
 * metadata, OCR text, and guidance events.
 */
export interface VeyraCaptureApi {
  listSources(): Promise<{
    readonly success: boolean;
    readonly data?: { readonly sources: readonly CaptureSourceInfo[] };
    readonly error?: Error;
  }>;

  getPermissionStatus(): Promise<{
    readonly success: boolean;
    readonly data?: { readonly permission: { readonly screen: ScreenPermissionState } };
    readonly error?: Error;
  }>;

  requestPermission(): Promise<{
    readonly success: boolean;
    readonly data?: { readonly permission: { readonly screen: ScreenPermissionState } };
    readonly error?: Error;
  }>;

  start(request: {
    readonly sourceId: string;
    readonly runtimeSessionId?: string;
  }): Promise<{
    readonly success: boolean;
    readonly data?: { readonly session: VeyraCaptureSessionInfo };
    readonly error?: Error;
  }>;

  pause(request: { readonly sessionId: string }): Promise<{
    readonly success: boolean;
    readonly data?: { readonly session: VeyraCaptureSessionInfo };
    readonly error?: Error;
  }>;

  resume(request: { readonly sessionId: string }): Promise<{
    readonly success: boolean;
    readonly data?: { readonly session: VeyraCaptureSessionInfo };
    readonly error?: Error;
  }>;

  stop(request: { readonly sessionId: string }): Promise<{
    readonly success: boolean;
    readonly data?: { readonly session: VeyraCaptureSessionInfo };
    readonly error?: Error;
  }>;

  status(request: { readonly sessionId: string }): Promise<{
    readonly success: boolean;
    readonly data?: { readonly session: VeyraCaptureSessionInfo };
    readonly error?: Error;
  }>;

  /** Subscribe to capture state, frame metadata, OCR, and error events. */
  onEvent(callback: (event: ScreenCaptureEvent) => void): () => void;
}

/**
 * Audio-to-runtime API exposed to the renderer.
 *
 * Microphone audio is captured in the trusted renderer only after an explicit
 * permission request and is streamed to main as bounded PCM chunks for
 * transcription. Raw audio is never returned to the renderer or persisted.
 */
export interface VeyraAudioRuntimeApi {
  startLiveSession(request: {
    readonly sessionId: string;
    readonly consentGiven?: boolean;
    readonly permissionGranted?: boolean;
  }): Promise<AudioRuntimeIpcResult<AudioTranscriptionBridgeState>>;

  stopLiveSession(request: {
    readonly sessionId: string;
  }): Promise<AudioRuntimeIpcResult<{ readonly sessionId: string }>>;

  pauseLiveSession(request: {
    readonly sessionId: string;
  }): Promise<AudioRuntimeIpcResult<AudioTranscriptionBridgeState>>;

  resumeLiveSession(request: {
    readonly sessionId: string;
  }): Promise<AudioRuntimeIpcResult<AudioTranscriptionBridgeState>>;

  liveSessionState(request: {
    readonly sessionId: string;
  }): Promise<AudioRuntimeIpcResult<AudioTranscriptionBridgeState>>;

  ingestChunk(
    request: AudioRuntimeChunkRequest,
  ): Promise<AudioRuntimeIpcResult<AudioIngestResult>>;

  submitTranscript(request: {
    readonly sessionId: string;
    readonly text: string;
  }): Promise<AudioRuntimeIpcResult<unknown>>;

  /** Subscribe to main-process state, transcript, and error events. */
  onEvent(callback: (event: AudioRuntimeBridgeEvent) => void): () => void;
}

export interface VeyraPracticeApi {
  createSession(request: unknown): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  getSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  listSessions(request?: unknown): Promise<{ readonly success: boolean; readonly data?: readonly any[]; readonly error?: Error }>;
  submitAnswer(request: { readonly sessionId: string; readonly questionId: string; readonly answerText: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  nextQuestion(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  pauseSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  resumeSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  completeSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  getReport(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  deleteSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: { readonly sessionId: string }; readonly error?: Error }>;
}
export interface VeyraRuntimeApi {
  createSession(request: { readonly mode: "practice" | "live"; readonly candidateId?: string; readonly targetRole?: string; readonly domain?: string; readonly interviewType?: string; readonly jobDescription?: string; readonly questionCount?: number; readonly title?: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  startSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  pauseSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  resumeSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  cancelSession(request: { readonly sessionId: string; readonly reason?: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  completeSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  getState(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  processQuestion(request: { readonly sessionId: string; readonly text: string; readonly source?: "typed" | "voice_transcript" | "screen_context" | "practice_answer"; readonly generateAI?: boolean; readonly aiProvider?: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  submitAnswer(request: { readonly sessionId: string; readonly questionId: string; readonly answerText: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
  deleteSession(request: { readonly sessionId: string }): Promise<{ readonly success: boolean; readonly data?: { readonly sessionId: string }; readonly error?: Error }>;
  updateNotes(request: { readonly sessionId: string; readonly notes: string }): Promise<{ readonly success: boolean; readonly data?: any; readonly error?: Error }>;
}
export interface VeyraCandidateApi {
  listProfiles(): Promise<{
    readonly success: boolean;
    readonly data?: readonly CandidateProfile[];
    readonly error?: Error;
  }>;
  getProfile(request: CandidateProfileRequest): Promise<{
    readonly success: boolean;
    readonly data?: CandidateProfile;
    readonly error?: Error;
  }>;
  saveProfile(request: CandidateProfileSaveRequest): Promise<{
    readonly success: boolean;
    readonly data?: { readonly candidateId: string };
    readonly error?: Error;
  }>;
  deleteProfile(request: CandidateProfileRequest): Promise<{
    readonly success: boolean;
    readonly error?: Error;
  }>;
  listRecords(request: CandidateRecordRequest): Promise<{
    readonly success: boolean;
    readonly data?: readonly (
      | CandidateExperience
      | CandidateProject
      | CandidateSkill
      | CandidateStory
    )[];
    readonly error?: Error;
  }>;
  getRecord(request: CandidateRecordRequest & { readonly recordId: string }): Promise<{
    readonly success: boolean;
    readonly data?: CandidateExperience | CandidateProject | CandidateSkill | CandidateStory;
    readonly error?: Error;
  }>;
  saveRecord(request: CandidateRecordSaveRequest): Promise<{
    readonly success: boolean;
    readonly error?: Error;
  }>;
  deleteRecord(request: CandidateRecordRequest & { readonly recordId: string }): Promise<{
    readonly success: boolean;
    readonly error?: Error;
  }>;
}

/**
 * Global renderer Window augmentation.
 *
 * React code can safely access:
 *
 * window.veyra.app
 * window.veyra.window
 * window.veyra.hardware
 * window.veyra.ai
 * window.veyra.interview
 * window.veyra.document
 * window.veyra.memory
 * window.veyra.candidate
 */
declare global {
  interface Window {
    readonly veyra: VeyraDesktopAPI;
  }
}

export {};
