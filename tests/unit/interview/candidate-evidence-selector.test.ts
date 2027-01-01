import { describe, expect, it } from "vitest";

import { selectCandidateEvidence } from "../../../core/interview/retrieval/CandidateEvidenceSelector";

describe("selectCandidateEvidence", () => {
  const evidence = [
    {
      id: "unrelated",
      type: "project",
      text: "Built a React Native portfolio application.",
      verified: true,
      confidence: 0.99,
    },
    {
      id: "story",
      type: "story",
      text: "Automated monthly reporting and reduced manual reporting time.",
      verified: false,
      confidence: 0.8,
    },
    {
      id: "experience",
      type: "experience",
      text: "Operations Analyst responsible for monthly reporting.",
      verified: true,
      confidence: 0.75,
    },
  ] as const;

  it("ranks relevant evidence above unrelated high-confidence records", () => {
    const selected = selectCandidateEvidence(
      evidence,
      "Tell me about improving monthly reporting.",
    );

    expect(selected.map((item) => item.id)).toEqual(
      expect.arrayContaining(["story", "experience"]),
    );
    expect(selected.map((item) => item.id)).not.toContain("unrelated");
  });

  it("returns no evidence for an empty or non-specific question", () => {
    expect(selectCandidateEvidence(evidence, "")).toEqual([]);
    expect(selectCandidateEvidence(evidence, "Can you tell me about it?")).toEqual([]);
  });

  it("honors a bounded result limit", () => {
    expect(
      selectCandidateEvidence(evidence, "monthly reporting", 1).map((item) => item.id),
    ).toEqual(["experience"]);
    expect(
      selectCandidateEvidence(evidence, "monthly reporting", 100),
    ).toHaveLength(2);
  });
});
