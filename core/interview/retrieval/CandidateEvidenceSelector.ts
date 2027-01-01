export interface CandidateEvidenceForSelection {
  readonly id: string;
  readonly type: string;
  readonly text: string;
  readonly verified: boolean;
  readonly confidence?: number;
}

const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 8;

const QUESTION_STOP_WORDS = new Set([
  "a", "about", "an", "and", "are", "as", "at", "be", "can", "candidate",
  "describe", "did", "do", "does", "during", "evidence", "experience",
  "for", "from", "give", "have", "how", "i", "if", "in", "interview",
  "is", "it", "me", "of", "on", "or", "our", "please", "relevant", "share",
  "tell", "that", "the", "their", "this", "through", "time", "to", "us",
  "use", "using", "was", "we", "what", "when", "where", "which", "who",
  "why", "with", "you", "your",
]);

export function selectCandidateEvidence<T extends CandidateEvidenceForSelection>(
  evidence: readonly T[],
  question: string,
  limit = DEFAULT_LIMIT,
): readonly T[] {
  if (!question.trim() || evidence.length === 0) return Object.freeze([]);

  const queryTokens = new Set(
    tokenize(question).filter((token) => !QUESTION_STOP_WORDS.has(token)),
  );
  if (queryTokens.size === 0) return Object.freeze([]);

  const normalizedLimit = Number.isInteger(limit)
    ? Math.min(MAX_LIMIT, Math.max(1, limit))
    : DEFAULT_LIMIT;
  const questionPhrase = normalizePhrase(question);

  const ranked = evidence.flatMap((item, index) => {
    const evidenceTokens = new Set(tokenize(item.text));
    const matchedTokenCount = [...queryTokens].filter((token) =>
      evidenceTokens.has(token),
    ).length;
    if (matchedTokenCount === 0) return [];

    const normalizedText = normalizePhrase(item.text);
    return [{
      item,
      index,
      matchedTokenCount,
      phraseMatch:
        questionPhrase.length >= 12 && normalizedText.includes(questionPhrase),
    }];
  });

  ranked.sort(
    (left, right) =>
      right.matchedTokenCount - left.matchedTokenCount ||
      Number(right.phraseMatch) - Number(left.phraseMatch) ||
      Number(right.item.verified) - Number(left.item.verified) ||
      normalizedConfidence(right.item.confidence) -
        normalizedConfidence(left.item.confidence) ||
      left.index - right.index,
  );

  return Object.freeze(
    ranked.slice(0, normalizedLimit).map(({ item }) => item),
  );
}

function tokenize(value: string): string[] {
  return (value.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).map((token) => {
    if (token.length <= 4) return token;
    const withoutSuffix = token.replace(/(?:ing|ed|es|s)$/, "");
    return withoutSuffix.endsWith("e")
      ? withoutSuffix.slice(0, -1)
      : withoutSuffix;
  });
}

function normalizePhrase(value: string): string {
  return tokenize(value)
    .filter((token) => !QUESTION_STOP_WORDS.has(token))
    .join(" ");
}

function normalizedConfidence(confidence: number | undefined): number {
  return typeof confidence === "number" && Number.isFinite(confidence)
    ? Math.min(1, Math.max(0, confidence))
    : 0;
}
