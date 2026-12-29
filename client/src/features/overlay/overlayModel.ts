// ============================================================================
// FILE: client/src/features/overlay/overlayModel.ts
//
// PURPOSE:
// Pure, renderer-safe state shaping for the floating live-interview overlay.
// Keeps transcript ordering/deduplication, honest speaker labels, conversation
// hydration and OCR snippet formatting testable without a DOM.
//
// HONESTY RULES:
// - Speaker labels are shown only when the transcription pipeline supplies a
//   real speakerId. No interviewer/candidate role is inferred from audio.
// - Empty transcript/OCR text is never fabricated or padded.
// ============================================================================

export interface OverlayTranscriptEntry {
  readonly id: string;
  readonly text: string;
  /** Present only when the source truly supplied a speaker identifier. */
  readonly speakerLabel?: string;
  readonly at: number;
  readonly source: "audio" | "conversation" | "screen";
}

export interface OverlayTranscriptInput {
  readonly id?: string;
  readonly text: string;
  readonly speakerId?: string;
  readonly at?: number;
  readonly source?: OverlayTranscriptEntry["source"];
}

export const MAX_OVERLAY_TRANSCRIPT_ENTRIES = 60;

/**
 * Formats a speaker identifier supplied by a diarizing provider. Never
 * receives or invents a semantic role such as "Interviewer" or "Candidate".
 */
export function formatSpeakerLabel(speakerId: unknown): string | undefined {
  if (typeof speakerId !== "string") return undefined;
  const trimmed = speakerId.trim();
  if (!trimmed) return undefined;
  const match = /^speaker[-_\s]*([A-Za-z0-9]+)$/i.exec(trimmed);
  return match ? `Speaker ${match[1]}` : `Speaker ${trimmed}`;
}

/**
 * Appends one finalized transcript segment, ignoring empty or duplicate
 * segments and bounding retained history for long interviews.
 */
export function appendTranscriptEntry(
  entries: readonly OverlayTranscriptEntry[],
  incoming: OverlayTranscriptInput,
  limit: number = MAX_OVERLAY_TRANSCRIPT_ENTRIES,
): OverlayTranscriptEntry[] {
  const text = incoming.text.replace(/\s+/g, " ").trim();
  if (!text) return [...entries];

  const at =
    typeof incoming.at === "number" && Number.isFinite(incoming.at) && incoming.at > 0
      ? incoming.at
      : Date.now();
  const id =
    typeof incoming.id === "string" && incoming.id.trim()
      ? incoming.id.trim()
      : `${at}-${text.slice(0, 48)}`;

  if (entries.some((entry) => entry.id === id)) {
    return [...entries];
  }

  const next: OverlayTranscriptEntry = {
    id,
    text,
    ...(formatSpeakerLabel(incoming.speakerId)
      ? { speakerLabel: formatSpeakerLabel(incoming.speakerId) }
      : {}),
    at,
    source: incoming.source ?? "audio",
  };

  const bounded = [...entries, next];
  return bounded.length > limit ? bounded.slice(bounded.length - limit) : bounded;
}

interface ConversationTurnLike {
  readonly id?: unknown;
  readonly text?: unknown;
  readonly speakerId?: unknown;
  readonly timestamp?: unknown;
}

interface ConversationAnalysisLike {
  readonly turn?: ConversationTurnLike;
  readonly recentTurns?: readonly ConversationTurnLike[];
}

function parseTurnTime(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Reconstructs recent conversation turns from runtime state so an overlay
 * opened mid-interview shows context that was captured before it loaded.
 * Only finalized turn text and genuinely supplied speaker ids are used.
 */
export function hydrateConversationContext(
  state: unknown,
  limit: number = 20,
): OverlayTranscriptEntry[] {
  if (!state || typeof state !== "object") return [];
  const turns = (state as { readonly turns?: unknown }).turns;
  if (!Array.isArray(turns)) return [];

  const entries: OverlayTranscriptEntry[] = [];
  const seen = new Set<string>();

  for (const rawAnalysis of turns) {
    if (!rawAnalysis || typeof rawAnalysis !== "object") continue;
    const analysis = rawAnalysis as ConversationAnalysisLike;
    const candidates: readonly ConversationTurnLike[] = Array.isArray(analysis.recentTurns)
      ? analysis.recentTurns
      : analysis.turn
        ? [analysis.turn]
        : [];

    for (const turn of candidates) {
      if (!turn || typeof turn !== "object") continue;
      const text = typeof turn.text === "string" ? turn.text.replace(/\s+/g, " ").trim() : "";
      if (!text) continue;
      const id =
        typeof turn.id === "string" && turn.id.trim()
          ? turn.id.trim()
          : `turn-${entries.length}`;
      const key = `${id}:${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const speakerLabel = formatSpeakerLabel(turn.speakerId);
      entries.push({
        id,
        text,
        ...(speakerLabel ? { speakerLabel } : {}),
        at: parseTurnTime(turn.timestamp),
        source: "conversation",
      });
    }
  }

  return entries.length > limit ? entries.slice(entries.length - limit) : entries;
}

/**
 * Normalizes OCR text into a bounded, display-safe snippet. Returns undefined
 * when there is no readable text instead of showing a placeholder as content.
 */
export function formatScreenContext(
  text: unknown,
  maxLength: number = 480,
): string | undefined {
  if (typeof text !== "string") return undefined;
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1))}…`;
}
