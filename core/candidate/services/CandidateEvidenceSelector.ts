// ============================================================================
// FILE: core/candidate/services/CandidateEvidenceSelector.ts
//
// PURPOSE:
// Deterministically rank candidate evidence for a question while preserving
// provenance. This is lexical ranking over real candidate records (profile,
// experience, projects, skills, STAR stories, ingested evidence); it does not
// invent facts or synthesize embeddings.
// ============================================================================

import type { CandidateEvidence } from "../contracts/CandidateEvidence";

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "could", "did",
  "do", "does", "for", "from", "had", "has", "have", "how", "i", "in", "into",
  "is", "it", "its", "me", "my", "of", "on", "or", "our", "please", "so", "tell",
  "that", "the", "their", "them", "then", "there", "these", "they", "this", "to",
  "us", "was", "we", "were", "what", "when", "where", "which", "who", "why",
  "will", "with", "would", "you", "your",
]);

const BEHAVIORAL_CUES = [
  "time", "situation", "challenge", "conflict", "led", "lead", "teamwork",
  "failure", "mistake", "achievement", "proud", "example", "experience",
  "disagreement", "pressure", "deadline", "stakeholder", "problem",
];

export interface RankedCandidateEvidence {
  readonly evidence: CandidateEvidence;
  readonly score: number;
  readonly matchedTerms: readonly string[];
}

function stem(term: string): string {
  let value = term.toLowerCase();
  if (value.length > 5 && value.endsWith("ing")) value = value.slice(0, -3);
  else if (value.length > 4 && value.endsWith("ed")) value = value.slice(0, -2);
  else if (value.length > 4 && value.endsWith("es")) value = value.slice(0, -2);
  else if (value.length > 3 && value.endsWith("s")) value = value.slice(0, -1);
  if (value.length > 4 && value.endsWith("e")) value = value.slice(0, -1);
  return value;
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9+#._\s-]/g, " ")
    .split(/[\s/]+/)
    .map((term) => term.replace(/^[-_.]+|[-_.]+$/g, ""))
    .filter((term) => term.length >= 2 && !STOP_WORDS.has(term));
}

/**
 * Returns up to `limit` evidence items ordered by deterministic lexical
 * relevance. Stories receive a small boost for behavioral cues, and verified
 * records break ties ahead of unverified ones.
 */
export function selectRelevantCandidateEvidence(
  evidence: readonly CandidateEvidence[],
  query: string,
  limit = 8,
): readonly RankedCandidateEvidence[] {
  if (!Array.isArray(evidence) || evidence.length === 0) return [];
  const max = Math.min(Math.max(Math.trunc(limit) || 8, 1), 24);
  const queryTerms = [...new Set(tokenize(query ?? ""))];
  const loweredQuery = (query ?? "").toLowerCase();
  const behavioral = BEHAVIORAL_CUES.some((cue) => loweredQuery.includes(cue));

  const ranked = evidence
    .map((item, index) => {
      const text = item?.text?.trim() ?? "";
      if (!text) return undefined;
      const haystack = text.toLowerCase();
      const evidenceTokens = tokenize(text);
      const evidenceStems = new Set(evidenceTokens.map(stem));
      const matchedTerms = queryTerms.filter(
        (term) => haystack.includes(term) || evidenceStems.has(stem(term)),
      );
      let score = matchedTerms.length * 3;
      if (queryTerms.length > 0) {
        score += (matchedTerms.length / queryTerms.length) * 2;
      }
      if (behavioral && item.type === "story") score += 2.5;
      if (behavioral && item.type === "experience") score += 1;
      if (behavioral && item.type === "project") score += 0.75;
      if (item.type === "skill") score += 0.25;
      if (item.verified) score += 0.5;
      score += Math.max(0, Math.min(1, Number(item.confidence) || 0)) * 0.5;
      return { item, score, matchedTerms, index };
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, max)
    .map(({ item, score, matchedTerms }) => Object.freeze({
      evidence: item,
      score: Math.round(score * 100) / 100,
      matchedTerms: Object.freeze(matchedTerms),
    }));

  return Object.freeze(ranked);
}
