# Veyra Interview Runtime Flow (Current)

## Canonical orchestration (Phase 9)
- **Runtime:** `core/interview/runtime/UnifiedInterviewRuntime.ts`
- **Intelligence:** reuses `core/interview/services/InterviewIntelligence.ts` (domain classification, question understanding, answer planning/evaluation, communication feedback, follow-ups) and `core/conversation/services/ConversationAnalyzer.ts`.
- **Persistence:** `SessionRepository`, `QuestionRepository`, `AnswerRepository`, optional `MemoryRepository` (SQLite/profile-scoped). Session settings store additive runtime metadata (`interviewMode`, `candidateId`, `cancellationReason`).
- **Context/evidence:** optional `ContextManager` query + injected `retrieveCandidateContext(profileId,candidateId,query)` hook + memory search; results surfaced as typed evidence with provenance (`candidateEvidenceIds`, `memoryIds`, `contextIds`, `factsGrounded`, assumptions, missing information). Candidate records are selected against the current question by `CandidateEvidenceSelector` (six by default, up to eight); selected evidence keeps its verification/confidence labels and IDs. This selector is deterministic lexical matching, not semantic retrieval, so paraphrases may be missed. Candidate retrieval failures surface as `CONTEXT_LOOKUP_FAILED` rather than silently omitting candidate evidence.
- **AI boundary:** optional injected `AIManager.generate` (local/BYOK/cloud routing owned by existing AI/policy layers). Runtime sends the question-specific `AnswerPlan` framework, target outcome, ordered steps, and cautions alongside selected evidence. It includes only bounded session metadata (interview type, target role, and domain), not the full job description. When AI generation is enabled and configured, it also supplies at most two completed question/answer exchanges from the same session (question capped at 280 characters; answer at 700). Prior answers are labelled self-reported and used only for continuity; the plan is treated as structure, not candidate fact. General technical knowledge is allowed, but experience is attributed to the candidate only when evidence supports it. Runtime never makes paid/provider calls directly in tests; failures/timeouts returned as unavailable (no silent fallback).

## Lifecycle
1. `createSession(config)` → persists draft session (practice/live, role/domain/JD/question count).
2. `startSession` / `pauseSession` / `resumeSession` / `cancelSession` / `completeSession` → status transitions with profile isolation checks and persisted settings/report on completion.
3. `processQuestion({sessionId,text,source})` → builds `ConversationAnalysis`, runs intelligence/classification/understanding/planning/follow-ups, retrieves evidence, persists question, optionally requests AI guidance, returns `InterviewRuntimeResponse`.
4. `submitAnswer({sessionId,questionId,answerText})` → evaluates/analyses communication/follow-ups, persists answer+evaluation payload, completes practice session when thresholds met, returns `InterviewRuntimeAnswerResult`.

## Desktop integration
- **IPC:** `desktop/ipc/interview-runtime.ipc.ts` (`runtime:*` channels in `shared/constants/events.ts`), sender-destroyed checks and active-profile requirement.
- **Lifecycle:** `desktop/main/appLifecycle.ts` constructs `UnifiedInterviewRuntime` with shared repos/intelligence/memory/context/AI manager and registers IPC.
- **Preload:** `window.veyra.runtime.*` and `window.veyra.practice.*` in `desktop/preload/api.ts`/`types.ts`.
- **UI:** `InterviewSetup`/`Preparation` create+start sessions; `QuestionPractice` uses practice engine IPC for adaptive Q/A/eval/report; `LiveInterview` submits typed/transcript text to runtime and shows grounded guidance/provenance with explicit user-initiated audio/capture controls; `History`/`SessionDetails` read persisted sessions/reports.

## Candidate evidence selection — 2027-01-01
- Current interview questions now filter candidate records in both interview preparation and the live runtime instead of placing the full candidate context into each request.
- Focused verification: 4 test files / 14 tests passed; Desktop typecheck, changed-file ESLint, Electron build, and `git diff --check` passed.
- This is implemented but not live-verified with a packaged interview. Retrieval remains lexical; semantic retrieval and paraphrase matching are still limitations.

## Interview-specific AI guidance — 2027-01-01
- AI generation now receives the answer planner's framework, target outcome, ordered response steps, and cautions. Behavioural and technical prompts are covered by focused assertions for `STAR_L` and `TET`.
- The prompt distinguishes response structure from candidate facts and permits general technical/hypothetical reasoning without attributing unsupported experience to the candidate.
- Focused runtime tests: 6 passed; Desktop typecheck and changed-file ESLint passed. No real provider or packaged interview was used.

## Session answer continuity — 2027-01-01
- AI guidance can receive only the last two completed question/answer pairs from the same persisted session. The current question is excluded; unanswered questions and exchanges from other sessions are not included.
- Each prior question is capped at 280 characters and each answer at 700 characters. Previous answers are explicitly treated as candidate self-reports, not independently verified evidence.
- The focused test verifies recent-pair selection, old-answer exclusion, per-session isolation, and truncation. No prior-answer lookup is performed when AI generation is disabled or no AI manager is configured.
- Focused continuity test: 1 passed; Desktop typecheck and changed-file ESLint passed. No real provider or packaged interview was used.

## Session role context — 2027-01-01
- AI guidance now receives the persisted interview type, target role (capped at 120 characters), and configured domain (capped at 80 characters), including after a runtime restart.
- The full job description is deliberately omitted to avoid injecting an unbounded document into every request.
- Focused tests verify restored session metadata and that the job description is not forwarded. Electron build and changed-file ESLint passed; no real provider or packaged interview was used.

## Coding and system-design planning — 2027-01-01
- Question understanding now recognizes coding exercises and system-design prompts instead of treating them as generic technical questions.
- The answer planner provides distinct `CODING_APPROACH` (clarify, approach, walkthrough, complexity, edge cases) and `SYSTEM_DESIGN` (requirements, interfaces/data model, architecture, scaling/failures, trade-offs) structures.
- `DomainAwarePlanner` preserves these question-specific frameworks rather than replacing them with the domain's generic preferred framework.
- Focused planning and runtime-prompt tests cover both structures. The Electron build passed; no live model/provider was used.

## Server/cloud contract (Phase 10)
- `POST /api/v1/interview/execute` in `server/src/app.ts`: authenticated, strict schema, explicit `externalProcessingConsent`, idempotency, BYOK/secret-field rejection, fail-closed 503 when `interviewGateway` DI not configured. Gateway types in `server/src/cloudGateway.ts`.

## Status/limits
- Runtime and key IPC/server/UI slices are **PARTIALLY VERIFIED** by focused tests/typechecks; real hardware capture/transcription, vision inference, and authorized cloud/provider execution remain **BLOCKED/NOT TESTED**.
## Audio → Intelligence pipeline (Phase 13/14)
- **Capture:** `desktop/audio/DesktopAudioCapture.ts` wrapped by `desktop/audio/AudioCaptureLifecycle.ts` (injectable; explicit grant/deny permission state machine; start/pause/resume/stop/dispose; state listeners). No automatic microphone activation; renderer never receives raw audio buffers.
- **Transcription adapter:** `core/audio/TranscriptionAdapter.ts` — `MockTranscriptionProvider` (deterministic, no real call/model download) vs `RealCloudWhisperAdapter`/`RealLocalWhisperAdapter` (real; cloud requires explicit consent). Factories enforce the mock/real boundary.
- **Assembly/segmentation:** `core/audio/LiveTranscriptSegmenter.ts` — bounded finalized-segment queue, duplicate suppression within a time window, absolute session timestamps, take-once semantics.
- **Bridge:** `desktop/audio/AudioTranscriptionBridge.ts` — capture chunk → transcription adapter → segmenter → `UnifiedInterviewRuntime.processQuestion(source: "voice_transcript")`. Only finalized transcript text reaches the runtime/intelligence; no raw audio crosses IPC.
- **IPC:** `desktop/ipc/audio-runtime.ipc.ts` (`AUDIO_RUNTIME_SESSION_START/STOP/STATE`, `AUDIO_TRANSCRIPT_SUBMIT`) with sender/profile validation; new `AUDIO_RUNTIME_*` channels in `shared/constants/events.ts`; preload `window.veyra.audioRuntime`; wired in `desktop/main/appLifecycle.ts`.
- **Live guidance:** `core/interview/live/QuestionBoundaryDetector.ts` (new/multi-part/follow-up/clarification detection) + `core/interview/live/LiveGuidanceEngine.ts` (debounce, duplicate suppression, cancellation, structured guidance: domain, competencies, main point, structure, talking points, evidence, omissions, follow-ups).

## Status/limits
- Runtime and key IPC/server/UI slices are **PARTIALLY VERIFIED** by focused tests/typechecks; real hardware capture/transcription, vision inference, and authorized cloud/provider execution remain **BLOCKED/NOT TESTED**.
