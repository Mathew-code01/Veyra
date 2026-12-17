import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../../shared/constants/events";
import { registerInterviewRuntimeIpc } from "../../../desktop/ipc/interview-runtime.ipc";

function makeIpcMain() {
  const handlers = new Map<string, any>();
  return {
    ipcMain: {
      handle: vi.fn((channel: string, handler: any) => handlers.set(channel, handler)),
      removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
    } as unknown as IpcMain,
    handlers,
  };
}

describe("registerInterviewRuntimeIpc", () => {
  let runtime: any;
  let ipcMain: IpcMain;
  let handlers: Map<string, any>;
  let cleanup: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ ipcMain, handlers } = makeIpcMain());
    runtime = {
      createSession: vi.fn(async () => ({ sessionId: "s1", profileId: "p1", mode: "practice", status: "draft", turns: [] })),
      startSession: vi.fn(async () => ({ sessionId: "s1", profileId: "p1", mode: "practice", status: "active", turns: [] })),
      pauseSession: vi.fn(async () => ({ sessionId: "s1", profileId: "p1", mode: "live", status: "paused", turns: [] })),
      resumeSession: vi.fn(async () => ({ sessionId: "s1", profileId: "p1", mode: "live", status: "active", turns: [] })),
      cancelSession: vi.fn(async () => ({ sessionId: "s1", profileId: "p1", mode: "live", status: "failed", turns: [] })),
      completeSession: vi.fn(async () => ({ sessionId: "s1", profileId: "p1", mode: "practice", status: "completed", turns: [] })),
      getState: vi.fn(async () => ({ sessionId: "s1", profileId: "p1", mode: "practice", status: "active", turns: [], lastQuestionId: "q1" })),
      processQuestion: vi.fn(async () => ({ sessionId: "s1", mode: "live", source: "typed", questionText: "Q", questionId: "q1", evidence: [], provenance: { candidateEvidenceIds: [], memoryIds: [], contextIds: [], factsGrounded: false, assumptions: [], missingInformation: [] }, confidence: 0.5, followUps: [] })),
      submitAnswer: vi.fn(async () => ({ sessionId: "s1", questionId: "q1", answerId: "a1", evaluation: { overallScore: 70 }, communication: { overallRating: "good" }, completed: false, evidence: [], provenance: { candidateEvidenceIds: [], memoryIds: [], contextIds: [], factsGrounded: false, assumptions: [], missingInformation: [] }, followUps: [] })),
    };
    cleanup = registerInterviewRuntimeIpc({
      runtime,
      getActiveProfileId: () => "p1",
      ipcMain,
    });
  });

  const sender = { sender: { isDestroyed: () => false } } as any;

  it("requires active profile and valid sender", async () => {
    cleanup();
    ({ ipcMain, handlers } = makeIpcMain());
    registerInterviewRuntimeIpc({ runtime, getActiveProfileId: () => undefined, ipcMain });
    const h = handlers.get(IPC_CHANNELS.RUNTIME_CREATE_SESSION);
    const res = await h(sender, { mode: "practice", targetRole: "Engineer" });
    expect(res.success).toBe(false);
  });

  it("creates and controls runtime sessions via validated IPC", async () => {
    const create = handlers.get(IPC_CHANNELS.RUNTIME_CREATE_SESSION);
    const created = await create(sender, { mode: "practice", targetRole: "Engineer", questionCount: 3 });
    expect(created.success).toBe(true);
    expect(runtime.createSession).toHaveBeenCalled();

    const start = handlers.get(IPC_CHANNELS.RUNTIME_START_SESSION);
    expect((await start(sender, { sessionId: "s1" })).success).toBe(true);
    expect(runtime.startSession).toHaveBeenCalledWith("s1");

    const pause = handlers.get(IPC_CHANNELS.RUNTIME_PAUSE_SESSION);
    expect((await pause(sender, { sessionId: "s1" })).success).toBe(true);
    const resume = handlers.get(IPC_CHANNELS.RUNTIME_RESUME_SESSION);
    expect((await resume(sender, { sessionId: "s1" })).success).toBe(true);
    const cancel = handlers.get(IPC_CHANNELS.RUNTIME_CANCEL_SESSION);
    expect((await cancel(sender, { sessionId: "s1", reason: "user" })).success).toBe(true);
    expect(runtime.cancelSession).toHaveBeenCalledWith("s1", "user");
  });

  it("blocks starting a new session when an update is required but still allows an existing session to resume", async () => {
    cleanup();
    const gated = makeIpcMain();
    const gatedCleanup = registerInterviewRuntimeIpc({
      runtime,
      getActiveProfileId: () => "p1",
      getUpdateRequiredMessage: () => "Update VEYRA before starting another interview.",
      ipcMain: gated.ipcMain,
    });

    const start = await gated.handlers.get(IPC_CHANNELS.RUNTIME_START_SESSION)(sender, { sessionId: "s1" });
    expect(start.success).toBe(false);
    expect(start.error.message).toMatch(/update VEYRA/i);
    expect(runtime.startSession).not.toHaveBeenCalled();

    const resumed = await gated.handlers.get(IPC_CHANNELS.RUNTIME_RESUME_SESSION)(sender, { sessionId: "s1" });
    expect(resumed.success).toBe(true);
    expect(runtime.resumeSession).toHaveBeenCalledWith("s1");
    gatedCleanup();
  });

  it("processes questions and submits answers through canonical runtime", async () => {
    const process = handlers.get(IPC_CHANNELS.RUNTIME_PROCESS_QUESTION);
    const q = await process(sender, { sessionId: "s1", text: "Tell me about yourself", source: "voice_transcript", generateAI: false });
    expect(q.success).toBe(true);
    expect(runtime.processQuestion).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "s1", source: "voice_transcript", generateAI: false }));

    const submit = handlers.get(IPC_CHANNELS.RUNTIME_SUBMIT_ANSWER);
    const a = await submit(sender, { sessionId: "s1", questionId: "q1", answerText: "I am..." });
    expect(a.success).toBe(true);
    expect(runtime.submitAnswer).toHaveBeenCalledWith({ sessionId: "s1", questionId: "q1", answerText: "I am..." });
  });

  it("rejects every session operation when the session belongs to another profile", async () => {
    runtime.getState.mockResolvedValue({ sessionId: "s1", profileId: "p2", mode: "practice", status: "active", turns: [] });

    const calls: Array<[string, Record<string, unknown>]> = [
      [IPC_CHANNELS.RUNTIME_GET_STATE, { sessionId: "s1" }],
      [IPC_CHANNELS.RUNTIME_START_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.RUNTIME_PAUSE_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.RUNTIME_RESUME_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.RUNTIME_CANCEL_SESSION, { sessionId: "s1", reason: "x" }],
      [IPC_CHANNELS.RUNTIME_COMPLETE_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.RUNTIME_PROCESS_QUESTION, { sessionId: "s1", text: "Question?" }],
      [IPC_CHANNELS.RUNTIME_SUBMIT_ANSWER, { sessionId: "s1", questionId: "q1", answerText: "Answer" }],
    ];

    for (const [channel, payload] of calls) {
      const result = await handlers.get(channel)(sender, payload);
      expect(result.success, channel).toBe(false);
      expect(String(result.error?.message), channel).toMatch(/profile/i);
    }
    expect(runtime.startSession).not.toHaveBeenCalled();
    expect(runtime.pauseSession).not.toHaveBeenCalled();
    expect(runtime.resumeSession).not.toHaveBeenCalled();
    expect(runtime.cancelSession).not.toHaveBeenCalled();
    expect(runtime.completeSession).not.toHaveBeenCalled();
    expect(runtime.processQuestion).not.toHaveBeenCalled();
    expect(runtime.submitAnswer).not.toHaveBeenCalled();
  });

  it("validates and normalizes runtime session configuration", async () => {
    const create = handlers.get(IPC_CHANNELS.RUNTIME_CREATE_SESSION);
    const invalidMode = await create(sender, { mode: "interview" });
    expect(invalidMode.success).toBe(false);
    expect(runtime.createSession).not.toHaveBeenCalled();

    const result = await create(sender, {
      mode: "live",
      targetRole: "x".repeat(300),
      title: "y".repeat(300),
      jobDescription: "z".repeat(20_000),
      candidateId: "c".repeat(200),
      domain: "not-a-domain",
      interviewType: "not-a-type",
      questionCount: 999,
    });
    expect(result.success).toBe(true);
    const config = runtime.createSession.mock.calls[0][0];
    expect(config).toMatchObject({
      profileId: "p1",
      mode: "live",
      domain: undefined,
      interviewType: undefined,
      questionCount: 20,
      targetRole: "x".repeat(160),
      title: "y".repeat(160),
      jobDescription: "z".repeat(8000),
      candidateId: "c".repeat(80),
    });
  });

  it("rejects destroyed senders, invalid sources, oversized answers and failed authorization", async () => {
    const destroyed = { sender: { isDestroyed: () => true } } as any;
    for (const channel of [
      IPC_CHANNELS.RUNTIME_CREATE_SESSION,
      IPC_CHANNELS.RUNTIME_START_SESSION,
      IPC_CHANNELS.RUNTIME_PROCESS_QUESTION,
      IPC_CHANNELS.RUNTIME_SUBMIT_ANSWER,
    ]) {
      const result = await handlers.get(channel)(destroyed, { sessionId: "s1", text: "Q" });
      expect(result.success, channel).toBe(false);
      expect(String(result.error?.message)).toMatch(/destroyed/i);
    }

    const process = handlers.get(IPC_CHANNELS.RUNTIME_PROCESS_QUESTION);
    expect((await process(sender, { sessionId: "s1", text: "Q", source: "injected" })).success).toBe(false);
    expect((await process(sender, { sessionId: "s1", text: "Q", responseMode: "injected" })).success).toBe(false);
    expect((await process(sender, { sessionId: "s1", text: "   " })).success).toBe(false);
    expect(runtime.processQuestion).not.toHaveBeenCalled();

    const submit = handlers.get(IPC_CHANNELS.RUNTIME_SUBMIT_ANSWER);
    expect((await submit(sender, { sessionId: "s1", questionId: "q1", answerText: "a".repeat(12001) })).success).toBe(false);
    expect((await submit(sender, { sessionId: "s1", questionId: "q1", answerText: 42 })).success).toBe(false);
    expect(runtime.submitAnswer).not.toHaveBeenCalled();

    cleanup();
    const denied = makeIpcMain();
    const deniedCleanup = registerInterviewRuntimeIpc({
      runtime,
      getActiveProfileId: () => "p1",
      authorizeStart: () => { throw new Error("Session start denied by policy."); },
      ipcMain: denied.ipcMain,
    });
    const deniedCreate = await denied.handlers.get(IPC_CHANNELS.RUNTIME_CREATE_SESSION)(sender, { mode: "live" });
    expect(deniedCreate.success).toBe(false);
    expect(runtime.createSession).not.toHaveBeenCalled();
    const deniedStart = await denied.handlers.get(IPC_CHANNELS.RUNTIME_START_SESSION)(sender, { sessionId: "s1" });
    expect(deniedStart.success).toBe(false);
    expect(runtime.startSession).not.toHaveBeenCalled();
    deniedCleanup();
  });

  it("cleans up handlers", () => {
    cleanup();
    expect((ipcMain.removeHandler as any).mock.calls.length).toBeGreaterThanOrEqual(9);
  });
});
