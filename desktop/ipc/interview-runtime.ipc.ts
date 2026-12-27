import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { IPC_CHANNELS } from "../../shared/constants/events";
import { INTERVIEW_DOMAINS, RESPONSE_MODES } from "../../shared/constants/interviewDomains";
import type { Result } from "../../shared/types/common";
import type {
  InterviewRuntimeAnswerResult,
  InterviewRuntimeMode,
  InterviewRuntimeResponse,
  RuntimeSessionState,
  UnifiedInterviewRuntime,
  UnifiedInterviewSessionConfig,
} from "../../core/interview/runtime/UnifiedInterviewRuntime";

export interface RegisterInterviewRuntimeIpcOptions {
  readonly runtime: UnifiedInterviewRuntime;
  readonly getActiveProfileId: () => string | undefined;
  readonly ipcMain: IpcMain;
  readonly getUpdateRequiredMessage?: () => string | undefined;
  /** Main-process authorization applied before a session can be created or started. */
  readonly authorizeStart?: () => void;
}

type State = { sessionId: string; profileId: string; candidateId?: string; mode: InterviewRuntimeMode; status: string; lastQuestionId?: string; notes?: string };
export type RuntimeStateResult = Result<State>;
export type RuntimeProcessResult = Result<InterviewRuntimeResponse>;
export type RuntimeAnswerResult = Result<InterviewRuntimeAnswerResult>;

const SESSION_MODES = ["behavioral", "technical", "coding", "system_design", "product", "case", "communication", "mixed"] as const;
const MAX_SHORT_TEXT = 160;
const MAX_LONG_TEXT = 8000;
const MAX_ANSWER_LENGTH = 12000;

function asObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export function registerInterviewRuntimeIpc(options: RegisterInterviewRuntimeIpcOptions): () => void {
  const { runtime, getActiveProfileId, ipcMain, getUpdateRequiredMessage, authorizeStart } = options;

  const requireProfile = (event: IpcMainInvokeEvent): string => {
    if (event.sender.isDestroyed()) throw new Error("IPC sender was destroyed before execution.");
    const profileId = getActiveProfileId();
    if (!profileId) throw new Error("An active candidate profile is required.");
    return profileId;
  };

  /**
   * Defense-in-depth ownership check at the IPC boundary. The runtime enforces
   * profile isolation internally, but the handler must not invoke any session
   * operation before confirming the session belongs to the active profile.
   */
  const requireOwnedState = async (sessionId: string, profileId: string): Promise<RuntimeSessionState> => {
    const state = await runtime.getState(sessionId);
    if (!state || state.profileId !== profileId) {
      throw new Error("Session does not belong to the active candidate profile.");
    }
    return state;
  };

  const toState = (s: RuntimeSessionState): State => ({
    sessionId: s.sessionId,
    profileId: s.profileId,
    candidateId: s.candidateId,
    mode: s.mode,
    status: s.status,
    lastQuestionId: s.lastQuestionId,
    notes: s.notes,
  });

  const createHandler = async (event: IpcMainInvokeEvent, raw: unknown): Promise<RuntimeStateResult> => {
    try {
      const profileId = requireProfile(event);
      authorizeStart?.();
      const input = asObject(raw);
      let mode: InterviewRuntimeMode = "practice";
      if (input.mode === "live") {
        mode = "live";
      } else if (input.mode !== undefined && input.mode !== "practice") {
        throw new Error("Interview mode must be practice or live.");
      }
      const domain =
        typeof input.domain === "string" && INTERVIEW_DOMAINS.includes(input.domain as (typeof INTERVIEW_DOMAINS)[number])
          ? (input.domain as (typeof INTERVIEW_DOMAINS)[number])
          : undefined;
      const interviewType =
        typeof input.interviewType === "string" && SESSION_MODES.includes(input.interviewType as (typeof SESSION_MODES)[number])
          ? (input.interviewType as (typeof SESSION_MODES)[number])
          : undefined;
      const questionCount =
        typeof input.questionCount === "number" && Number.isInteger(input.questionCount)
          ? Math.min(20, Math.max(1, input.questionCount))
          : undefined;
      const config: UnifiedInterviewSessionConfig = {
        profileId,
        candidateId: typeof input.candidateId === "string" ? input.candidateId.trim().slice(0, 80) || undefined : undefined,
        mode,
        targetRole: typeof input.targetRole === "string" ? input.targetRole.trim().slice(0, MAX_SHORT_TEXT) || undefined : undefined,
        domain,
        interviewType,
        jobDescription: typeof input.jobDescription === "string" ? input.jobDescription.trim().slice(0, MAX_LONG_TEXT) || undefined : undefined,
        questionCount,
        title: typeof input.title === "string" ? input.title.trim().slice(0, MAX_SHORT_TEXT) || undefined : undefined,
      };
      const created = await runtime.createSession(config);
      return { success: true, data: await toState(created) };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error : new Error("Failed to create runtime session.") };
    }
  };

  const stateHandler = (action: "start" | "pause" | "resume" | "cancel" | "complete" | "get") =>
    async (event: IpcMainInvokeEvent, raw: unknown): Promise<RuntimeStateResult> => {
      try {
        const profileId = requireProfile(event);
        const input = asObject(raw);
        const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
        if (!sessionId) return { success: false, error: new Error("sessionId is required.") };
        const updateRequired = action === "start" ? getUpdateRequiredMessage?.() : undefined;
        if (updateRequired) {
          return { success: false, error: new Error(updateRequired) };
        }
        await requireOwnedState(sessionId, profileId);
        if (action === "start") {
          authorizeStart?.();
          await runtime.startSession(sessionId);
        }
        else if (action === "pause") await runtime.pauseSession(sessionId);
        else if (action === "resume") await runtime.resumeSession(sessionId);
        else if (action === "cancel") await runtime.cancelSession(sessionId, typeof input.reason === "string" ? input.reason.slice(0, 500) : undefined);
        else if (action === "complete") await runtime.completeSession(sessionId);
        const state = await runtime.getState(sessionId);
        if (state.profileId !== profileId) throw new Error("Session does not belong to the active candidate profile.");
        return { success: true, data: toState(state) };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error : new Error("Runtime session operation failed.") };
      }
    };

  const processHandler = async (event: IpcMainInvokeEvent, raw: unknown): Promise<RuntimeProcessResult> => {
    try {
      const profileId = requireProfile(event);
      const input = asObject(raw);
      const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      const text = typeof input.text === "string" ? input.text : "";
      if (!sessionId || !text.trim()) return { success: false, error: new Error("sessionId and text are required.") };
      if (input.source !== undefined && (typeof input.source !== "string" || !(["typed", "voice_transcript", "screen_context", "practice_answer"] as const).includes(input.source as any))) {
        return { success: false, error: new Error("Unsupported interview input source.") };
      }
      if (input.responseMode !== undefined && (typeof input.responseMode !== "string" || !(RESPONSE_MODES as readonly string[]).includes(input.responseMode))) {
        return { success: false, error: new Error("Unsupported response mode.") };
      }
      await requireOwnedState(sessionId, profileId);
      const source = (typeof input.source === "string" ? input.source : "typed") as "typed" | "voice_transcript" | "screen_context" | "practice_answer";
      const result = await runtime.processQuestion({
        sessionId,
        text,
        source,
        responseMode: input.responseMode as any,
        generateAI: input.generateAI === true,
        aiProvider: typeof input.aiProvider === "string" ? input.aiProvider.slice(0, 100) : undefined,
        aiRequestId: typeof input.aiRequestId === "string" ? input.aiRequestId.slice(0, 128) : undefined,
      });
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error : new Error("Failed to process interview question.") };
    }
  };

  const answerHandler = async (event: IpcMainInvokeEvent, raw: unknown): Promise<RuntimeAnswerResult> => {
    try {
      const profileId = requireProfile(event);
      const input = asObject(raw);
      const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      const questionId = typeof input.questionId === "string" ? input.questionId.trim() : "";
      if (!sessionId || !questionId) return { success: false, error: new Error("sessionId and questionId are required.") };
      if (typeof input.answerText !== "string" || input.answerText.length > MAX_ANSWER_LENGTH) {
        return { success: false, error: new Error(`answerText must be a string of at most ${MAX_ANSWER_LENGTH} characters.`) };
      }
      await requireOwnedState(sessionId, profileId);
      const result = await runtime.submitAnswer({ sessionId, questionId, answerText: input.answerText });
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error : new Error("Failed to submit runtime answer.") };
    }
  };

  const notesHandler = async (event: IpcMainInvokeEvent, raw: unknown): Promise<RuntimeStateResult> => {
    try {
      const profileId = requireProfile(event);
      const input = asObject(raw);
      const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) return { success: false, error: new Error("sessionId is required.") };
      if (typeof input.notes !== "string") return { success: false, error: new Error("notes must be a string.") };
      if (input.notes.length > 8000) return { success: false, error: new Error("notes must be at most 8,000 characters.") };
      await requireOwnedState(sessionId, profileId);
      const state = await runtime.updateSessionNotes(sessionId, input.notes);
      if (state.profileId !== profileId) throw new Error("Session does not belong to the active candidate profile.");
      return { success: true, data: toState(state) };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error : new Error("Failed to update session notes.") };
    }
  };

  const deleteHandler = async (event: IpcMainInvokeEvent, raw: unknown): Promise<Result<{ readonly sessionId: string }>> => {
    try {
      const profileId = requireProfile(event);
      const input = asObject(raw);
      const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
      if (!sessionId) return { success: false, error: new Error("sessionId is required.") };
      await requireOwnedState(sessionId, profileId);
      await runtime.deleteSession(sessionId);
      return { success: true, data: { sessionId } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error : new Error("Failed to delete session.") };
    }
  };

  ipcMain.handle(IPC_CHANNELS.RUNTIME_CREATE_SESSION, createHandler);
  ipcMain.handle(IPC_CHANNELS.RUNTIME_START_SESSION, stateHandler("start"));
  ipcMain.handle(IPC_CHANNELS.RUNTIME_PAUSE_SESSION, stateHandler("pause"));
  ipcMain.handle(IPC_CHANNELS.RUNTIME_RESUME_SESSION, stateHandler("resume"));
  ipcMain.handle(IPC_CHANNELS.RUNTIME_CANCEL_SESSION, stateHandler("cancel"));
  ipcMain.handle(IPC_CHANNELS.RUNTIME_COMPLETE_SESSION, stateHandler("complete"));
  ipcMain.handle(IPC_CHANNELS.RUNTIME_GET_STATE, stateHandler("get"));
  ipcMain.handle(IPC_CHANNELS.RUNTIME_PROCESS_QUESTION, processHandler);
  ipcMain.handle(IPC_CHANNELS.RUNTIME_SUBMIT_ANSWER, answerHandler);
  ipcMain.handle(IPC_CHANNELS.RUNTIME_DELETE_SESSION, deleteHandler);
  ipcMain.handle(IPC_CHANNELS.RUNTIME_UPDATE_NOTES, notesHandler);

  return () => {
    for (const ch of [
      IPC_CHANNELS.RUNTIME_CREATE_SESSION, IPC_CHANNELS.RUNTIME_START_SESSION, IPC_CHANNELS.RUNTIME_PAUSE_SESSION,
      IPC_CHANNELS.RUNTIME_RESUME_SESSION, IPC_CHANNELS.RUNTIME_CANCEL_SESSION, IPC_CHANNELS.RUNTIME_COMPLETE_SESSION,
      IPC_CHANNELS.RUNTIME_GET_STATE, IPC_CHANNELS.RUNTIME_PROCESS_QUESTION, IPC_CHANNELS.RUNTIME_SUBMIT_ANSWER,
      IPC_CHANNELS.RUNTIME_DELETE_SESSION, IPC_CHANNELS.RUNTIME_UPDATE_NOTES,
    ]) ipcMain.removeHandler(ch);
  };
}
