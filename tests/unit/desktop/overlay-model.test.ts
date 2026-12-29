import { describe, expect, it } from "vitest";

import {
  appendTranscriptEntry,
  formatScreenContext,
  formatSpeakerLabel,
  hydrateConversationContext,
  type OverlayTranscriptEntry,
} from "../../../client/src/features/overlay/overlayModel";

describe("overlay transcript and context model", () => {
  it("appends finalized segments once, ignores blanks, and keeps bounded history", () => {
    let entries: OverlayTranscriptEntry[] = [];
    entries = appendTranscriptEntry(entries, {
      id: "seg-1",
      text: "  Tell me about   your last project. ",
      at: 100,
    });
    entries = appendTranscriptEntry(entries, {
      id: "seg-1",
      text: "Tell me about your last project.",
      at: 100,
    });
    entries = appendTranscriptEntry(entries, { id: "blank", text: "   ", at: 110 });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: "seg-1",
      text: "Tell me about your last project.",
      at: 100,
      source: "audio",
    });
    expect(entries[0].speakerLabel).toBeUndefined();

    for (let index = 0; index < 5; index += 1) {
      entries = appendTranscriptEntry(
        entries,
        { id: `seg-${index + 2}`, text: `Segment ${index + 2}`, at: 200 + index },
        3,
      );
    }
    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.id)).toEqual(["seg-4", "seg-5", "seg-6"]);
  });

  it("shows speaker labels only when a real speaker id is supplied", () => {
    expect(formatSpeakerLabel(undefined)).toBeUndefined();
    expect(formatSpeakerLabel("")).toBeUndefined();
    expect(formatSpeakerLabel("   ")).toBeUndefined();
    expect(formatSpeakerLabel("speaker-1")).toBe("Speaker 1");
    expect(formatSpeakerLabel("speaker_b")).toBe("Speaker b");
    expect(formatSpeakerLabel("diarization-7")).toBe("Speaker diarization-7");

    const entries = appendTranscriptEntry([], {
      id: "labeled",
      text: "Hello there",
      speakerId: "speaker-2",
      at: 1,
    });
    expect(entries[0].speakerLabel).toBe("Speaker 2");

    const unlabeled = appendTranscriptEntry([], {
      id: "unlabeled",
      text: "No diarization available",
      at: 2,
    });
    expect(unlabeled[0].speakerLabel).toBeUndefined();
  });

  it("hydrates recent conversation turns from runtime state without duplicating them", () => {
    const state = {
      turns: [
        {
          turn: { id: "turn-1", text: "First question?", timestamp: "2026-12-29T10:00:00Z" },
          recentTurns: [
            { id: "turn-1", text: "First question?", timestamp: "2026-12-29T10:00:00Z" },
            {
              id: "turn-2",
              text: "An answer with detail.",
              speakerId: "speaker-1",
              timestamp: "2026-12-29T10:01:00Z",
            },
          ],
        },
        {
          recentTurns: [
            { id: "turn-2", text: "An answer with detail.", timestamp: "2026-12-29T10:01:00Z" },
            { id: "turn-3", text: "Follow-up question?", timestamp: "2026-12-29T10:02:00Z" },
          ],
        },
      ],
    };
    const hydrated = hydrateConversationContext(state);
    expect(hydrated.map((entry) => entry.id)).toEqual(["turn-1", "turn-2", "turn-3"]);
    expect(hydrated[1].speakerLabel).toBe("Speaker 1");
    expect(hydrated[0].speakerLabel).toBeUndefined();
    expect(hydrated.every((entry) => entry.source === "conversation")).toBe(true);
    expect(hydrateConversationContext(null)).toEqual([]);
    expect(hydrateConversationContext({ turns: "invalid" })).toEqual([]);
  });

  it("formats bounded OCR snippets and returns undefined for empty text", () => {
    expect(formatScreenContext(undefined)).toBeUndefined();
    expect(formatScreenContext("   \n\t ")).toBeUndefined();
    expect(formatScreenContext("  System design\nquestion  ")).toBe(
      "System design question",
    );
    const long = formatScreenContext("a".repeat(20), 10);
    expect(long).toBe(`${"a".repeat(9)}…`);
    expect(long).toHaveLength(10);
  });
});
