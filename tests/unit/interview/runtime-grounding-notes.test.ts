import { afterEach, describe, expect, it, vi } from "vitest";

import { UnifiedInterviewRuntime } from "../../../core/interview/runtime/UnifiedInterviewRuntime";
import { InterviewIntelligence } from "../../../core/interview/services/InterviewIntelligence";
import { SessionRepository } from "../../../database/repositories/sessionRepository";
import { QuestionRepository } from "../../../database/repositories/questionRepository";
import { AnswerRepository } from "../../../database/repositories/answerRepository";
import {
  createTestDatabase,
  destroyTestDatabase,
  getTestDatabase,
} from "../../helpers/database";

function insertProfile(id = "profile-1", name = "Test Profile") {
  getTestDatabase().sqlite
    .prepare(
      `INSERT INTO profiles (id, display_name, preferences, created_at, updated_at)
       VALUES (?, ?, '{}', '2026-01-01', '2026-01-01')`,
    )
    .run(id, name);
}

describe("UnifiedInterviewRuntime grounding, notes, and deletion", () => {
  let databasePath: string | undefined;

  afterEach(async () => {
    if (databasePath) {
      await destroyTestDatabase(databasePath);
      databasePath = undefined;
    }
  });

  function makeRuntime(contextManager?: any, profileId = "profile-1") {
    return new UnifiedInterviewRuntime({
      interviewIntelligence: new InterviewIntelligence(),
      sessionRepository: new SessionRepository(),
      questionRepository: new QuestionRepository(),
      answerRepository: new AnswerRepository(),
      contextManager,
      resolveProfileId: () => profileId,
    });
  }

  it("scopes document context retrieval to the session profile and includes saved notes", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");
    insertProfile("profile-2", "Other");

    const query = vi.fn(async (request: any) => ({
      query: request.query,
      retrieved: [],
      contexts: [
        {
          id: "ctx-1",
          text: "Job description asks for cache invalidation experience.",
          score: 0.9,
        },
      ],
      compressed: { text: "", sourceCount: 0, tokenEstimate: 0, contexts: [] },
    }));
    const contextManager = { query } as any;
    const runtime = makeRuntime(contextManager);
    const session = await runtime.createSession({
      profileId: "profile-1",
      mode: "live",
      targetRole: "Backend Engineer",
    });
    await runtime.startSession(session.sessionId);

    const updated = await runtime.updateSessionNotes(session.sessionId, "  Focus on distributed caching.  ");
    expect(updated.notes).toBe("Focus on distributed caching.");

    const result = await runtime.processQuestion({
      sessionId: session.sessionId,
      text: "How would you design a cache?",
      source: "typed",
    });

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { profileId: "profile-1" },
        sourceTypes: ["document"],
      }),
    );
    expect(result.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: `session-notes:${session.sessionId}`,
          text: expect.stringContaining("Focus on distributed caching."),
        }),
        expect.objectContaining({ id: "ctx-1" }),
      ]),
    );
    expect(result.provenance.contextIds).toEqual(
      expect.arrayContaining([`session-notes:${session.sessionId}`, "ctx-1"]),
    );

    // Notes survive a new runtime instance (recovery).
    const recovered = await makeRuntime().getState(session.sessionId);
    expect(recovered.notes).toBe("Focus on distributed caching.");
  });

  it("deletes an owned session and rejects deletion from another profile", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");
    insertProfile("profile-2", "Other");

    const runtime = makeRuntime();
    const session = await runtime.createSession({
      profileId: "profile-1",
      mode: "practice",
      targetRole: "Engineer",
    });
    await runtime.startSession(session.sessionId);

    const other = makeRuntime(undefined, "profile-2");
    await expect(other.deleteSession(session.sessionId)).rejects.toThrow(/profile/i);

    await runtime.deleteSession(session.sessionId);
    await expect(runtime.getState(session.sessionId)).rejects.toThrow(/not found/i);
    expect(new SessionRepository().getById(session.sessionId)).toBeUndefined();
  });

  it("rejects non-string notes and truncates oversized notes safely", async () => {
    databasePath = await createTestDatabase();
    insertProfile("profile-1");
    const runtime = makeRuntime();
    const session = await runtime.createSession({
      profileId: "profile-1",
      mode: "live",
      targetRole: "Engineer",
    });

    await expect(runtime.updateSessionNotes(session.sessionId, 123 as any)).rejects.toThrow(/text/i);
    const stored = await runtime.updateSessionNotes(session.sessionId, "x".repeat(9000));
    expect(stored.notes?.length).toBe(8000);
  });
});
