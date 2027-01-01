import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

import { UnifiedInterviewRuntime } from "../../../core/interview/runtime/UnifiedInterviewRuntime";
import { InterviewIntelligence } from "../../../core/interview/services/InterviewIntelligence";
import { SessionRepository } from "../../../database/repositories/sessionRepository";
import { QuestionRepository } from "../../../database/repositories/questionRepository";
import { AnswerRepository } from "../../../database/repositories/answerRepository";
import { MemoryRepository } from "../../../database/repositories/memoryRepository";
import type { AIManager } from "../../../core/ai/AIManager";
import {
  createTestDatabase,
  destroyTestDatabase,
  getTestDatabase,
} from "../../helpers/database";

function insertProfile(id = "profile-1", name = "Test Profile") {
  const db = getTestDatabase().sqlite;
  db.prepare(
    `INSERT INTO profiles (id, display_name, preferences, created_at, updated_at)
     VALUES (?, ?, '{}', '2026-01-01', '2026-01-01')`,
  ).run(id, name);
}

function makeMockAiManager(overrides?: Partial<{ generate: any }>): AIManager {
  return {
    generate: overrides?.generate ?? (async (_provider: string, request: any) => ({
      type: "text_generation",
      text: "Grounded guidance: state context, action, measurable result.",
      metadata: { provider: "mock", model: "mock-model", requestId: request.requestId, latencyMs: 5 },
    })),
  } as unknown as AIManager;
}

describe("UnifiedInterviewRuntime (Phase 9)", () => {
  let databasePath: string | undefined;

  afterEach(async () => {
    if (databasePath) {
      await destroyTestDatabase(databasePath);
      databasePath = undefined;
    }
  });

  it("pauses only active sessions when preparing for graceful shutdown", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");
    const sessionRepo = new SessionRepository();
    const active = sessionRepo.create({
      profileId: "profile-1",
      mode: "mixed",
      status: "active",
      settings: { interviewMode: "live" },
    });
    const completed = sessionRepo.create({
      profileId: "profile-1",
      mode: "mixed",
      status: "completed",
      settings: { interviewMode: "practice" },
    });

    const paused = sessionRepo.pauseActiveSessions();

    expect(paused.map((session) => session.id)).toEqual([active.id]);
    expect(sessionRepo.getById(active.id)?.status).toBe("paused");
    expect(sessionRepo.getById(active.id)?.endedAt).toBeNull();
    expect(sessionRepo.getById(completed.id)?.status).toBe("completed");
  });

  it("creates, starts, processes typed question, submits answer, persists and recovers practice session", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");

    const sessionRepo = new SessionRepository();
    const questionRepo = new QuestionRepository();
    const answerRepo = new AnswerRepository();
    const memoryRepo = new MemoryRepository();
    const intelligence = new InterviewIntelligence();

    const runtime = new UnifiedInterviewRuntime({
      interviewIntelligence: intelligence,
      sessionRepository: sessionRepo,
      questionRepository: questionRepo,
      answerRepository: answerRepo,
      memoryRepository: memoryRepo,
      aiManager: makeMockAiManager(),
      resolveProfileId: () => "profile-1",
      retrieveCandidateContext: async (_profileId, _candidateId, _query) => [
        { id: "cand-ev-1", source: "candidate" as const, text: "Led migration reducing latency by 30%.", verified: true },
      ],
    });

    const created = await runtime.createSession({
      profileId: "profile-1",
      candidateId: "cand-1",
      mode: "practice",
      targetRole: "Software Engineer",
      domain: "software_engineering",
      questionCount: 2,
    });
    expect(created.status).toBe("draft");
    expect(created.mode).toBe("practice");

    const started = await runtime.startSession(created.sessionId);
    expect(started.status).toBe("active");

    const q = await runtime.processQuestion({
      sessionId: created.sessionId,
      text: "Tell me about a time you improved system performance.",
      source: "typed",
      generateAI: true,
      aiRequestId: randomUUID(),
    });

    expect(q.questionId).toBeTruthy();
    expect(q.domain.primaryDomain).toBeDefined();
    expect(q.understanding.coreIntent.length).toBeGreaterThan(0);
    expect(q.evidence.some((e) => e.id === "cand-ev-1")).toBe(true);
    expect(q.provenance.candidateEvidenceIds).toContain("cand-ev-1");
    expect(q.provenance.factsGrounded).toBe(true);
    expect(q.ai?.executed).toBe(true);
    expect((q.ai?.text ?? "").length).toBeGreaterThan(0);

    const a1 = await runtime.submitAnswer({
      sessionId: created.sessionId,
      questionId: q.questionId!,
      answerText: "I optimized database queries and caching, reducing p95 latency by 30%.",
      source: "practice_answer",
    });
    expect(a1.answerId).toBeTruthy();
    expect(a1.evaluation.overallScore).toBeGreaterThan(0);
    expect(a1.communication.overallRating).toBeDefined();
    expect(a1.followUps.length).toBeGreaterThanOrEqual(0);

    // Persistence/recovery: new runtime instance can reload session state
    const runtime2 = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      resolveProfileId: () => "profile-1",
    });
    const recovered = await runtime2.getState(created.sessionId);
    expect(recovered.sessionId).toBe(created.sessionId);
    expect(recovered.profileId).toBe("profile-1");
    expect(recovered.mode).toBe("practice");
  });

  it("surfaces candidate retrieval failures instead of continuing without evidence", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");

    const runtime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      resolveProfileId: () => "profile-1",
      retrieveCandidateContext: async () => {
        throw new Error("candidate store unavailable");
      },
    });
    const session = await runtime.createSession({
      profileId: "profile-1",
      candidateId: "candidate-1",
      mode: "live",
    });
    await runtime.startSession(session.sessionId);

    await expect(
      runtime.processQuestion({
        sessionId: session.sessionId,
        text: "Tell me about your reporting experience.",
        source: "typed",
      }),
    ).rejects.toMatchObject({
      code: "CONTEXT_LOOKUP_FAILED",
      details: { stage: "context", candidateId: "candidate-1" },
    });
  });

  it("includes the question-specific answer plan in AI guidance without treating it as candidate evidence", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");

    const prompts: Array<{ system: string; user: string }> = [];
    const aiManager = makeMockAiManager({
      generate: async (_provider, request) => {
        prompts.push({
          system: request.messages[0].content,
          user: request.messages[1].content,
        });
        return {
          type: "text_generation",
          text: "Use the suggested structure and stay grounded.",
          metadata: { provider: "mock", model: "mock-model", requestId: request.requestId, latencyMs: 5 },
        };
      },
    });
    const runtime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      aiManager,
      resolveProfileId: () => "profile-1",
      retrieveCandidateContext: async () => [],
    });
    const session = await runtime.createSession({
      profileId: "profile-1",
      mode: "practice",
      targetRole: "Software Engineer",
    });
    await runtime.startSession(session.sessionId);

    await runtime.processQuestion({
      sessionId: session.sessionId,
      text: "Tell me about a time you had a serious disagreement with a coworker. How did you resolve it?",
      source: "typed",
      generateAI: true,
    });
    await runtime.processQuestion({
      sessionId: session.sessionId,
      text: "Can you explain how database indexes work?",
      source: "typed",
      generateAI: true,
    });
    await runtime.processQuestion({
      sessionId: session.sessionId,
      text: "Design a resilient distributed system for processing payments at scale.",
      source: "typed",
      generateAI: true,
    });
    await runtime.processQuestion({
      sessionId: session.sessionId,
      text: "Given an integer array, write a function to return a pair that sums to a target and explain time and space complexity.",
      source: "typed",
      generateAI: true,
    });

    expect(prompts).toHaveLength(4);
    expect(prompts[0].user).toContain("Framework: STAR_L");
    expect(prompts[0].user).toContain("Situation:");
    expect(prompts[1].user).toContain("Framework: TET");
    expect(prompts[1].user).toContain("Technical Explanation:");
    expect(prompts[2].user).toContain("Framework: SYSTEM_DESIGN");
    expect(prompts[2].user).toContain("Requirements & Assumptions:");
    expect(prompts[3].user).toContain("Framework: CODING_APPROACH");
    expect(prompts[3].user).toContain("Complexity:");
    expect(prompts[3].user).toContain("Edge Cases & Tests:");
    for (const prompt of prompts) {
      expect(prompt.system).toContain("attribute experience to the candidate only when supported");
      expect(prompt.user).toContain("Candidate evidence:\n(none provided)");
    }
  });

  it("restores role and interview type metadata without sending the full job description", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");

    let prompt = "";
    const aiManager = makeMockAiManager({
      generate: async (_provider, request) => {
        prompt = request.messages[1].content;
        return {
          type: "text_generation",
          text: "Use the role context and answer plan.",
          metadata: { provider: "mock", model: "mock-model", requestId: request.requestId, latencyMs: 5 },
        };
      },
    });
    const sessionRepository = new SessionRepository();
    const setupRuntime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository,
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      resolveProfileId: () => "profile-1",
    });
    const session = await setupRuntime.createSession({
      profileId: "profile-1",
      mode: "practice",
      interviewType: "system_design",
      targetRole: "Principal Platform Engineer",
      domain: "software_engineering",
      jobDescription: "PRIVATE_JOB_DESCRIPTION_SENTINEL",
    });
    await setupRuntime.startSession(session.sessionId);

    const generationRuntime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      aiManager,
      resolveProfileId: () => "profile-1",
      retrieveCandidateContext: async () => [],
    });
    await generationRuntime.processQuestion({
      sessionId: session.sessionId,
      text: "How would you design a resilient event processing system?",
      source: "typed",
      generateAI: true,
    });

    expect(prompt).toContain(
      'Interview session metadata (not candidate evidence): {"interviewType":"system_design","targetRole":"Principal Platform Engineer","domain":"software_engineering"}',
    );
    expect(prompt).not.toContain("PRIVATE_JOB_DESCRIPTION_SENTINEL");
  });

  it("uses only bounded recent answers from the same session for interview continuity", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");

    let prompt = "";
    const aiManager = makeMockAiManager({
      generate: async (_provider, request) => {
        prompt = request.messages[1].content;
        return {
          type: "text_generation",
          text: "Build on the candidate's recent answer without repeating it.",
          metadata: { provider: "mock", model: "mock-model", requestId: request.requestId, latencyMs: 5 },
        };
      },
    });
    const runtime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      aiManager,
      resolveProfileId: () => "profile-1",
      retrieveCandidateContext: async () => [],
    });
    const session = await runtime.createSession({ profileId: "profile-1", mode: "practice" });
    const otherSession = await runtime.createSession({ profileId: "profile-1", mode: "practice" });
    await runtime.startSession(session.sessionId);
    await runtime.startSession(otherSession.sessionId);

    const exchanges = [
      ["Tell me about an older project.", "OLDER_ANSWER_DO_NOT_INCLUDE"],
      ["How did you handle the incident?", "RECENT_ANSWER_ALPHA"],
      [
        "What did you do to improve latency?",
        `RECENT_ANSWER_BETA ${"detail ".repeat(120)}TRUNCATED_HISTORY_SENTINEL`,
      ],
    ] as const;
    for (const [questionText, answerText] of exchanges) {
      const question = await runtime.processQuestion({
        sessionId: session.sessionId,
        text: questionText,
        source: "typed",
      });
      await runtime.submitAnswer({
        sessionId: session.sessionId,
        questionId: question.questionId!,
        answerText,
      });
    }

    const unrelatedQuestion = await runtime.processQuestion({
      sessionId: otherSession.sessionId,
      text: "Tell me about a different project.",
      source: "typed",
    });
    await runtime.submitAnswer({
      sessionId: otherSession.sessionId,
      questionId: unrelatedQuestion.questionId!,
      answerText: "OTHER_SESSION_ANSWER_DO_NOT_INCLUDE",
    });

    await runtime.processQuestion({
      sessionId: session.sessionId,
      text: "How would you explain that latency improvement to this interviewer?",
      source: "typed",
      generateAI: true,
    });

    expect(prompt).toContain("Recent completed exchanges (candidate self-reports; continuity only)");
    expect(prompt).toContain("How did you handle the incident?");
    expect(prompt).toContain("RECENT_ANSWER_ALPHA");
    expect(prompt).toContain("What did you do to improve latency?");
    expect(prompt).toContain("RECENT_ANSWER_BETA");
    expect(prompt).not.toContain("OLDER_ANSWER_DO_NOT_INCLUDE");
    expect(prompt).not.toContain("OTHER_SESSION_ANSWER_DO_NOT_INCLUDE");
    expect(prompt).not.toContain("TRUNCATED_HISTORY_SENTINEL");
  });

  it("supports pause, resume, cancellation and enforces profile isolation", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");
    insertProfile("profile-2", "Other");

    const runtime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      resolveProfileId: () => "profile-1",
    });

    const session = await runtime.createSession({
      profileId: "profile-1",
      mode: "live",
      targetRole: "Product Manager",
    });
    await runtime.startSession(session.sessionId);

    const paused = await runtime.pauseSession(session.sessionId);
    expect(paused.status).toBe("paused");
    await expect(runtime.processQuestion({
      sessionId: session.sessionId,
      text: "What is your strategy?",
      source: "voice_transcript",
    })).rejects.toThrow(/paused/i);

    const resumed = await runtime.resumeSession(session.sessionId);
    expect(resumed.status).toBe("active");

    const cancelled = await runtime.cancelSession(session.sessionId, "User stopped");
    expect(cancelled.status).toBe("failed");

    const runtimeOther = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      resolveProfileId: () => "profile-2",
    });
    await expect(runtimeOther.getState(session.sessionId)).rejects.toThrow(/profile/i);
  });

  it("handles missing evidence and AI failure/timeout without fabricating facts", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");

    const failingAi = makeMockAiManager({
      generate: async () => { throw new Error("Provider timeout"); },
    });

    const runtime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      aiManager: failingAi,
      resolveProfileId: () => "profile-1",
      retrieveCandidateContext: async () => [],
    });

    const session = await runtime.createSession({
      profileId: "profile-1",
      mode: "practice",
      targetRole: "Analyst",
      questionCount: 1,
    });
    await runtime.startSession(session.sessionId);

    const res = await runtime.processQuestion({
      sessionId: session.sessionId,
      text: "Describe a complex analysis you delivered.",
      source: "typed",
      generateAI: true,
    });

    expect(res.evidence.length).toBe(0);
    expect(res.provenance.factsGrounded).toBe(false);
    expect(res.provenance.assumptions.length).toBeGreaterThan(0);
    expect(res.ai?.executed).toBe(false);
    expect((res.ai?.unavailableReason ?? "").toLowerCase()).toContain("timeout");
  });

  it("respects cancellation signal", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");
    const runtime = new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      resolveProfileId: () => "profile-1",
    });
    const session = await runtime.createSession({ profileId: "profile-1", mode: "live", targetRole: "Nurse" });
    await runtime.startSession(session.sessionId);
    const ac = new AbortController();
    ac.abort();
    await expect(runtime.processQuestion({
      sessionId: session.sessionId,
      text: "How do you handle triage?",
      source: "voice_transcript",
      signal: ac.signal,
    })).rejects.toThrow();
  });
});
