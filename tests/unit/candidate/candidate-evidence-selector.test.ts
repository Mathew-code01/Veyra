import { describe, expect, it } from "vitest";

import { selectRelevantCandidateEvidence } from "../../../core/candidate/services/CandidateEvidenceSelector";
import type { CandidateEvidence } from "../../../core/candidate/contracts/CandidateEvidence";

function evidence(
  id: string,
  type: CandidateEvidence["type"],
  text: string,
  extra: Partial<CandidateEvidence> = {},
): CandidateEvidence {
  return {
    id,
    candidateId: "cand-1",
    type,
    text,
    verified: false,
    confidence: 0.8,
    ...extra,
  };
}

describe("selectRelevantCandidateEvidence", () => {
  it("ranks real candidate evidence by lexical relevance and boosts STAR stories for behavioral questions", () => {
    const items = [
      evidence("skill-sql", "skill", "SQL | Category: data"),
      evidence("story-conflict", "story", "Story: Resolving release conflict\nSituation: Two teams blocked a launch.\nTask: Align stakeholders.\nAction: Facilitated a joint rollout plan.\nResult: Launched two weeks early."),
      evidence("exp-frontend", "experience", "Frontend Engineer at Acme. Built accessibility tooling."),
    ];

    const ranked = selectRelevantCandidateEvidence(items, "Tell me about a time you resolved a conflict with stakeholders", 2);
    expect(ranked[0]?.evidence.id).toBe("story-conflict");
    expect(ranked[0]?.matchedTerms).toEqual(expect.arrayContaining(["resolved", "conflict", "stakeholders"]));
    expect(ranked).toHaveLength(2);
  });

  it("preserves verified tie-breaks and handles empty input", () => {
    expect(selectRelevantCandidateEvidence([], "anything")).toEqual([]);
    const verified = evidence("verified-story", "story", "Led caching migration", { verified: true });
    const unverified = evidence("plain-story", "story", "Led caching migration", { verified: false });
    const ranked = selectRelevantCandidateEvidence([unverified, verified], "caching migration", 2);
    expect(ranked.map((r) => r.evidence.id)).toEqual(["verified-story", "plain-story"]);
  });

  it("filters blank evidence", () => {
    const ranked = selectRelevantCandidateEvidence([evidence("blank", "skill", "   ")], "query");
    expect(ranked).toEqual([]);
  });
});
