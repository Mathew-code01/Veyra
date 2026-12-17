import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";

import { IPC_CHANNELS } from "../../../shared/constants/events";
import { registerPracticeIpc } from "../../../desktop/ipc/practice.ipc";
import type { PracticeSessionEngine } from "../../../core/interview/practice/PracticeSessionEngine";

function makeIpcMain() {
  const handlers = new Map<string, (...args: any[]) => Promise<any>>();
  const ipcMain = {
    handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
      handlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  } as unknown as IpcMain;
  return { ipcMain, handlers };
}

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: "s1",
    profileId: "p1",
    title: "Mock Interview",
    status: "active",
    targetRole: "Engineer",
    questionCount: 5,
    questionsAnswered: 0,
    ...overrides,
  };
}

describe("practice IPC", () => {
  let engine: {
    createSession: ReturnType<typeof vi.fn>;
    startSession: ReturnType<typeof vi.fn>;
    getSessionState: ReturnType<typeof vi.fn>;
    listSessions: ReturnType<typeof vi.fn>;
    submitAnswer: ReturnType<typeof vi.fn>;
    nextQuestion: ReturnType<typeof vi.fn>;
    pauseSession: ReturnType<typeof vi.fn>;
    resumeSession: ReturnType<typeof vi.fn>;
    completeSession: ReturnType<typeof vi.fn>;
    getSessionReport: ReturnType<typeof vi.fn>;
  };
  let ipcMain: IpcMain;
  let handlers: Map<string, (...args: any[]) => Promise<any>>;
  let cleanup: () => void;
  const sender = { sender: { isDestroyed: () => false } } as any;

  beforeEach(() => {
    engine = {
      createSession: vi.fn(async () => session({ id: "s-new", status: "draft" })),
      startSession: vi.fn(async () => session({ id: "s-new", status: "active" })),
      getSessionState: vi.fn(async () => session()),
      listSessions: vi.fn(async () => [session()]),
      submitAnswer: vi.fn(async () => ({ answerId: "a1", evaluation: {}, communication: {}, completed: false })),
      nextQuestion: vi.fn(async () => ({ id: "q2", text: "Next?" })),
      pauseSession: vi.fn(async () => session({ status: "paused" })),
      resumeSession: vi.fn(async () => session({ status: "active" })),
      completeSession: vi.fn(async () => ({ overallScore: 80 })),
      getSessionReport: vi.fn(() => ({ overallScore: 80 })),
    };
    ({ ipcMain, handlers } = makeIpcMain());
    cleanup = registerPracticeIpc({
      practiceEngine: engine as unknown as PracticeSessionEngine,
      getActiveProfileId: () => "p1",
      ipcMain,
    });
  });

  it("registers and removes all practice channels", () => {
    for (const channel of [
      IPC_CHANNELS.PRACTICE_CREATE_SESSION,
      IPC_CHANNELS.PRACTICE_GET_SESSION,
      IPC_CHANNELS.PRACTICE_LIST_SESSIONS,
      IPC_CHANNELS.PRACTICE_SUBMIT_ANSWER,
      IPC_CHANNELS.PRACTICE_NEXT_QUESTION,
      IPC_CHANNELS.PRACTICE_PAUSE_SESSION,
      IPC_CHANNELS.PRACTICE_RESUME_SESSION,
      IPC_CHANNELS.PRACTICE_COMPLETE_SESSION,
      IPC_CHANNELS.PRACTICE_GET_REPORT,
    ]) {
      expect(handlers.has(channel), channel).toBe(true);
    }
    cleanup();
    expect(handlers.size).toBe(0);
  });

  it("creates and starts a session with validated and bounded configuration", async () => {
    const result = await handlers.get(IPC_CHANNELS.PRACTICE_CREATE_SESSION)!(sender, {
      targetRole: "  Software Engineer  ",
      title: "  Prep  ",
      jobDescription: "d".repeat(9000),
      domain: "not-a-domain",
      interviewType: "not-a-type",
      experienceLevel: "not-a-level",
      difficulty: "not-a-difficulty",
      questionCount: 99,
      candidateId: "c".repeat(100),
    });
    expect(result.success).toBe(true);
    expect(engine.createSession).toHaveBeenCalledWith({
      profileId: "p1",
      targetRole: "Software Engineer",
      title: "Prep",
      jobDescription: "d".repeat(8000),
      domain: undefined,
      interviewType: "mixed",
      experienceLevel: "mid",
      difficulty: "intermediate",
      candidateId: "c".repeat(80),
      questionCount: 20,
    });
    expect(engine.startSession).toHaveBeenCalledWith("s-new");
    expect(engine.getSessionState).toHaveBeenCalledWith("s-new");
  });

  it("rejects missing, blank and oversized target roles", async () => {
    const create = handlers.get(IPC_CHANNELS.PRACTICE_CREATE_SESSION)!;
    for (const targetRole of [undefined, "", "   ", "x".repeat(161), 42]) {
      const result = await create(sender, { targetRole });
      expect(result.success).toBe(false);
      expect(String(result.error?.message)).toMatch(/target role/i);
    }
    expect(engine.createSession).not.toHaveBeenCalled();
  });

  it("honors update-required gate and start authorization", async () => {
    cleanup();
    const gated = makeIpcMain();
    let authorizeCalls = 0;
    registerPracticeIpc({
      practiceEngine: engine as unknown as PracticeSessionEngine,
      getActiveProfileId: () => "p1",
      getUpdateRequiredMessage: () => "Update VEYRA first.",
      authorizeStart: () => { authorizeCalls += 1; },
      ipcMain: gated.ipcMain,
    });
    const gatedCreate = await gated.handlers.get(IPC_CHANNELS.PRACTICE_CREATE_SESSION)!(sender, { targetRole: "Engineer" });
    expect(gatedCreate.success).toBe(false);
    expect(String(gatedCreate.error?.message)).toMatch(/update VEYRA/i);
    expect(engine.createSession).not.toHaveBeenCalled();
    expect(authorizeCalls).toBe(0);

    const denied = makeIpcMain();
    registerPracticeIpc({
      practiceEngine: engine as unknown as PracticeSessionEngine,
      getActiveProfileId: () => "p1",
      authorizeStart: () => { throw new Error("Start not authorized."); },
      ipcMain: denied.ipcMain,
    });
    const deniedCreate = await denied.handlers.get(IPC_CHANNELS.PRACTICE_CREATE_SESSION)!(sender, { targetRole: "Engineer" });
    expect(deniedCreate.success).toBe(false);
    expect(engine.createSession).not.toHaveBeenCalled();
  });

  it("requires an active profile and a live sender", async () => {
    const destroyed = { sender: { isDestroyed: () => true } } as any;
    for (const [channel, payload] of [
      [IPC_CHANNELS.PRACTICE_CREATE_SESSION, { targetRole: "Engineer" }],
      [IPC_CHANNELS.PRACTICE_GET_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_LIST_SESSIONS, undefined],
      [IPC_CHANNELS.PRACTICE_SUBMIT_ANSWER, { sessionId: "s1", questionId: "q1", answerText: "hello" }],
      [IPC_CHANNELS.PRACTICE_NEXT_QUESTION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_PAUSE_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_RESUME_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_COMPLETE_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_GET_REPORT, { sessionId: "s1" }],
    ] as const) {
      const result = await handlers.get(channel)!(destroyed, payload);
      expect(result.success, channel).toBe(false);
      expect(String(result.error?.message), channel).toMatch(/destroyed/i);
    }

    cleanup();
    const noProfile = makeIpcMain();
    registerPracticeIpc({
      practiceEngine: engine as unknown as PracticeSessionEngine,
      getActiveProfileId: () => undefined,
      ipcMain: noProfile.ipcMain,
    });
    expect((await noProfile.handlers.get(IPC_CHANNELS.PRACTICE_LIST_SESSIONS)!(sender)).success).toBe(false);
    expect((await noProfile.handlers.get(IPC_CHANNELS.PRACTICE_GET_SESSION)!(sender, { sessionId: "s1" })).success).toBe(false);
    expect(engine.getSessionState).not.toHaveBeenCalled();
  });

  it("blocks cross-profile reads and mutations for all session channels", async () => {
    engine.getSessionState.mockResolvedValue(session({ profileId: "p2" }));

    const operations: Array<[string, Record<string, unknown>]> = [
      [IPC_CHANNELS.PRACTICE_GET_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_SUBMIT_ANSWER, { sessionId: "s1", questionId: "q1", answerText: "hello" }],
      [IPC_CHANNELS.PRACTICE_NEXT_QUESTION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_PAUSE_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_RESUME_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_COMPLETE_SESSION, { sessionId: "s1" }],
      [IPC_CHANNELS.PRACTICE_GET_REPORT, { sessionId: "s1" }],
    ];
    for (const [channel, payload] of operations) {
      const result = await handlers.get(channel)!(sender, payload);
      expect(result.success, channel).toBe(false);
      expect(String(result.error?.message), channel).toMatch(/profile/i);
    }
    expect(engine.submitAnswer).not.toHaveBeenCalled();
    expect(engine.nextQuestion).not.toHaveBeenCalled();
    expect(engine.pauseSession).not.toHaveBeenCalled();
    expect(engine.resumeSession).not.toHaveBeenCalled();
    expect(engine.completeSession).not.toHaveBeenCalled();
    expect(engine.getSessionReport).not.toHaveBeenCalled();

    const list = await handlers.get(IPC_CHANNELS.PRACTICE_LIST_SESSIONS)!(sender);
    expect(list.success).toBe(true);
    expect(engine.listSessions).toHaveBeenCalledWith("p1");
  });

  it("validates answer payloads and session status before submitting", async () => {
    const submit = handlers.get(IPC_CHANNELS.PRACTICE_SUBMIT_ANSWER)!;
    expect((await submit(sender, { sessionId: "s1", questionId: "q1" })).success).toBe(false);
    expect((await submit(sender, { sessionId: "s1", questionId: "q1", answerText: "   " })).success).toBe(false);
    expect((await submit(sender, { sessionId: "s1", questionId: "q1", answerText: "x".repeat(12001) })).success).toBe(false);
    expect((await submit(sender, { sessionId: "s1", questionId: "", answerText: "hello" })).success).toBe(false);
    expect(engine.submitAnswer).not.toHaveBeenCalled();

    engine.getSessionState.mockResolvedValue(session({ status: "paused" }));
    const paused = await submit(sender, { sessionId: "s1", questionId: "q1", answerText: "hello" });
    expect(paused.success).toBe(false);
    expect(String(paused.error?.message)).toMatch(/resume/i);
    expect(engine.submitAnswer).not.toHaveBeenCalled();

    engine.getSessionState.mockResolvedValue(session({ status: "active" }));
    const ok = await submit(sender, { sessionId: "s1", questionId: "q1", answerText: "  hello  " });
    expect(ok.success).toBe(true);
    expect(engine.submitAnswer).toHaveBeenCalledWith("s1", "q1", "hello");
  });

  it("runs read and state transitions for the owned session", async () => {
    const get = await handlers.get(IPC_CHANNELS.PRACTICE_GET_SESSION)!(sender, { sessionId: " s1 " });
    expect(get.success).toBe(true);
    expect(get.data.profileId).toBe("p1");

    const next = await handlers.get(IPC_CHANNELS.PRACTICE_NEXT_QUESTION)!(sender, { sessionId: "s1" });
    expect(next.success).toBe(true);
    expect(engine.nextQuestion).toHaveBeenCalledWith("s1");

    expect((await handlers.get(IPC_CHANNELS.PRACTICE_PAUSE_SESSION)!(sender, { sessionId: "s1" })).success).toBe(true);
    expect((await handlers.get(IPC_CHANNELS.PRACTICE_RESUME_SESSION)!(sender, { sessionId: "s1" })).success).toBe(true);
    expect((await handlers.get(IPC_CHANNELS.PRACTICE_COMPLETE_SESSION)!(sender, { sessionId: "s1" })).success).toBe(true);
    expect(engine.completeSession).toHaveBeenCalledWith("s1");
    const report = await handlers.get(IPC_CHANNELS.PRACTICE_GET_REPORT)!(sender, { sessionId: "s1" });
    expect(report.success).toBe(true);
    expect(engine.getSessionReport).toHaveBeenCalledWith("s1");

    expect((await handlers.get(IPC_CHANNELS.PRACTICE_GET_SESSION)!(sender, {})).success).toBe(false);
  });

  it("returns engine failures as unsuccessful results", async () => {
    engine.pauseSession.mockRejectedValue(new Error("Session s1 not found."));
    const paused = await handlers.get(IPC_CHANNELS.PRACTICE_PAUSE_SESSION)!(sender, { sessionId: "s1" });
    expect(paused.success).toBe(false);
    expect(String(paused.error?.message)).toMatch(/not found/i);
  });
});
