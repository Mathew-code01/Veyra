import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  EyeOff,
  Layers,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Sliders,
} from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

export function LiveInterview() {
  const [params] = useSearchParams();
  const sessionIdParam = params.get("sessionId") ?? "";
  const [sessionId, setSessionId] = useState(sessionIdParam);
  const [runtimeState, setRuntimeState] = useState<any>();
  const [input, setInput] = useState("");
  const [last, setLast] = useState<any>();
  const [audioStatus, setAudioStatus] = useState<string>(
    "Off — user action required before microphone capture starts"
  );
  const [audioActive, setAudioActive] = useState(false);
  const [captureStatus, setCaptureStatus] = useState<string>(
    "Off — user action required before screen sources are enumerated"
  );
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const runtime = (window as any).veyra?.runtime;
  const audio = (window as any).veyra?.audio;
  const captureApi = (window as any).veyra?.capture;

  const refresh = async (id: string) => {
    if (!runtime || !id) return;
    const st = await runtime.getState({ sessionId: id });
    if (st?.success) setRuntimeState(st.data);
  };

  useEffect(() => {
    if (sessionId) void refresh(sessionId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const createLive = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!runtime) throw new Error("Runtime API unavailable.");
      const created = await runtime.createSession({
        mode: "live",
        targetRole: "Interview Candidate",
        interviewType: "mixed",
        domain: "general_employment",
      });
      if (!created?.success || !created?.data?.sessionId) {
        throw new Error(created?.error?.message ?? "Failed to create live session.");
      }
      await runtime.startSession({ sessionId: created.data.sessionId });
      setSessionId(created.data.sessionId);
      await refresh(created.data.sessionId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create live session.");
    } finally {
      setBusy(false);
    }
  };

  const submitQuestion = async (
    source: "typed" | "voice_transcript" | "screen_context"
  ) => {
    if (!sessionId || !input.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await runtime.processQuestion({
        sessionId,
        text: input,
        source,
        generateAI: false,
      });
      if (!res?.success) {
        throw new Error(res?.error?.message ?? "Failed to process question.");
      }
      setLast(res.data);
      setInput("");
      await refresh(sessionId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to process question.");
    } finally {
      setBusy(false);
    }
  };

  const pause = async () => {
    if (!sessionId) return;
    await runtime.pauseSession({ sessionId });
    await refresh(sessionId);
  };

  const resume = async () => {
    if (!sessionId) return;
    await runtime.resumeSession({ sessionId });
    await refresh(sessionId);
  };

  const stop = async () => {
    if (!sessionId) return;
    await runtime.completeSession({ sessionId });
    setAudioActive(false);
    await refresh(sessionId);
  };

  const openOverlay = async () => {
    try {
      if (!window.veyra?.overlay?.show) {
        setError("VEYRA Desktop overlay is unavailable in this environment.");
        return;
      }
      const result = await window.veyra.overlay.show(
        sessionId ? { sessionId } : undefined
      );
      if (!result.success) {
        throw new Error(result.error?.message ?? "Could not open the overlay.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the overlay.");
    }
  };

  const startAudio = async () => {
    if (!sessionId) {
      setAudioStatus("Create or start a live session first.");
      return;
    }
    if (!audio?.startSession) {
      setAudioStatus("Audio IPC unavailable.");
      return;
    }
    try {
      const res = await audio.startSession({ sessionId });
      if (res?.success) {
        setAudioActive(true);
        setAudioStatus(
          `Capture session active (${res.data?.sessionId ?? sessionId}). Hardware availability depends on OS permission; no raw audio is exposed to renderer.`
        );
      } else {
        setAudioActive(false);
        setAudioStatus(res?.error?.message ?? "Audio capture could not be started.");
      }
    } catch (e) {
      setAudioActive(false);
      setAudioStatus(e instanceof Error ? e.message : "Audio capture failed.");
    }
  };

  const stopAudio = async () => {
    if (!audio?.stopSession || !sessionId) return;
    try {
      await audio.stopSession({ sessionId });
      setAudioActive(false);
      setAudioStatus("Capture stopped by user.");
    } catch {
      setAudioActive(false);
      setAudioStatus("Stop requested (status unknown).");
    }
  };

  const checkCapture = async () => {
    if (!captureApi?.listSources) {
      setCaptureStatus("Capture IPC unavailable.");
      return;
    }
    try {
      const res = await captureApi.listSources({});
      if (res?.success) {
        setCaptureStatus(
          `Sources enumerated: ${(res.data?.sources ?? []).length}. Screen capture stays user-initiated.`
        );
      } else {
        setCaptureStatus(res?.error?.message ?? "Capture sources unavailable.");
      }
    } catch (e) {
      setCaptureStatus(e instanceof Error ? e.message : "Capture unavailable.");
    }
  };

  const statusTone =
    runtimeState?.status === "active"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : runtimeState?.status === "paused"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : "border-[#E2E5EF] bg-slate-50 text-[#4E5A7E]";

  return (
    <PageContainer>
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6B4FE0]">
            Interview workspace
          </p>
          <h1 className="mt-1.5 text-[28px] font-bold tracking-tight text-[#182044] sm:text-[32px]">
            Live Copilot
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-[#4E5A7E]">
            Your private workspace for interview context and grounded guidance. Microphone and screen access stay off until you explicitly start them.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/interview/setup">
            <Button variant="outline">
              <Sliders size={14} /> Setup
            </Button>
          </Link>
          <Button variant="outline" onClick={() => void openOverlay()}>
            <Layers size={14} /> Open floating overlay
          </Button>
          <Button onClick={() => void createLive()} loading={busy && !sessionId}>
            <Sparkles size={14} /> New live session
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Private Overlay Banner */}
      <section
        aria-label="Private Overlay information"
        className="mt-5 flex flex-col gap-3 rounded-2xl border border-[#D6CBFF] bg-[#F5F2FF] px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#D6CBFF] bg-white text-[#6B4FE0]">
            <EyeOff size={17} />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[#182044]">Private Overlay</h2>
              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-[#5638C4] border border-[#D6CBFF]">
                OS &amp; App Dependent
              </span>
            </div>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-[#4E5A7E]">
              Keep your VEYRA workspace separate from the screen you share, where supported by your operating system and screen-sharing application. Visibility depends on the capture method and conferencing software.
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          className="shrink-0 border-[#D6CBFF] bg-white text-[#182044] hover:bg-[#ECE9FB]"
          onClick={() => void openOverlay()}
        >
          Open overlay
        </Button>
      </section>

      {/* Main Two-Column Workspace */}
      <div className="mt-6 grid gap-5 xl:grid-cols-3">
        {/* Left 2 cols: Session Controls + Question Input + Telemetry */}
        <div className="space-y-5 xl:col-span-2">
          <Card className="overflow-hidden border-[#E2E5EF] bg-white shadow-[0_12px_36px_-28px_rgba(24,32,68,0.28)]">
            <CardHeader className="border-b border-[#E2E5EF] bg-[#F8F9FD] px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-[#182044]">Session workspace</h2>
                  <p className="mt-0.5 text-xs text-[#8891A9]">
                    Session ID:{" "}
                    <span className="font-mono text-[#182044]">
                      {sessionId || "Not started"}
                    </span>{" "}
                    · Mode: <span className="capitalize">{runtimeState?.mode ?? "live"}</span>
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold capitalize ${statusTone}`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      runtimeState?.status === "active"
                        ? "bg-emerald-500 animate-pulse"
                        : runtimeState?.status === "paused"
                        ? "bg-amber-500"
                        : "bg-slate-400"
                    }`}
                  />
                  {runtimeState?.status ?? "Idle"}
                </span>
              </div>
            </CardHeader>

            <CardContent className="space-y-5 p-5">
              {/* Session & Capture Controls */}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={audioActive ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => void startAudio()}
                  disabled={!sessionId}
                >
                  <Mic size={14} /> Start microphone
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void stopAudio()}
                  disabled={!sessionId || !audioActive}
                >
                  <MicOff size={14} /> Stop microphone
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void checkCapture()}
                  disabled={!sessionId}
                >
                  <Monitor size={14} /> List capture sources
                </Button>
                <div className="mx-1 hidden h-8 w-px bg-[#E2E5EF] sm:block" />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void pause()}
                  disabled={!sessionId}
                >
                  <Pause size={14} /> Pause
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void resume()}
                  disabled={!sessionId}
                >
                  <Play size={14} /> Resume
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void stop()}
                  disabled={!sessionId}
                  className="text-rose-700 hover:bg-rose-50 hover:border-rose-200"
                >
                  <Square size={14} /> Stop session
                </Button>
              </div>

              {/* Explicit Capture Status Tiles */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#E2E5EF] bg-[#F8F9FD] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#182044]">
                      <Mic size={14} className={audioActive ? "text-emerald-600" : "text-[#8891A9]"} />
                      Microphone status
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        audioActive
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-200/70 text-slate-600"
                      }`}
                    >
                      {audioActive ? "Active" : "Off"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#4E5A7E]">{audioStatus}</p>
                </div>

                <div className="rounded-xl border border-[#E2E5EF] bg-[#F8F9FD] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#182044]">
                      <Monitor size={14} className="text-[#8891A9]" />
                      Screen context
                    </span>
                    <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                      User-triggered
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#4E5A7E]">{captureStatus}</p>
                </div>
              </div>

              {/* Question Input */}
              <div>
                <label
                  htmlFor="live-question-input"
                  className="block text-xs font-semibold uppercase tracking-[0.08em] text-[#4E5A7E]"
                >
                  Question or transcript segment
                </label>
                <textarea
                  id="live-question-input"
                  className="mt-2 min-h-28 w-full rounded-xl border border-[#E2E5EF] bg-white px-3.5 py-2.5 text-sm text-[#182044] placeholder-[#8891A9] shadow-sm transition focus:border-[#6B4FE0] focus:outline-none focus:ring-2 focus:ring-[#ECE9FB]"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Type or paste an interviewer question or transcript segment…"
                />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() => void submitQuestion("typed")}
                    disabled={!sessionId || !input.trim() || busy}
                  >
                    <Send size={14} /> Analyze typed question
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void submitQuestion("voice_transcript")}
                    disabled={!sessionId || !input.trim() || busy}
                  >
                    Analyze as transcript
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right col: Grounded Guidance & Evidence */}
        <Card className="border-[#E2E5EF] bg-white shadow-[0_12px_36px_-28px_rgba(24,32,68,0.28)]">
          <CardHeader className="border-b border-[#E2E5EF] bg-[#F8F9FD] px-5 py-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#182044]">Grounded guidance</h2>
              <ShieldCheck size={15} className="text-[#6B4FE0]" />
            </div>
          </CardHeader>
          <CardContent className="space-y-4 p-5 text-sm">
            {!last ? (
              <div className="rounded-xl border border-dashed border-[#D5D8E6] bg-[#F8F9FD] p-5 text-center">
                <p className="text-xs font-semibold text-[#182044]">
                  No question analysed yet
                </p>
                <p className="mt-1.5 text-xs leading-5 text-[#4E5A7E]">
                  Start a live session and submit a question to see domain detection, suggested talking points, and verified candidate evidence. No candidate facts are fabricated.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#D6CBFF] bg-[#F5F2FF] p-3.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#6B4FE0]">
                    Detected question
                  </p>
                  <p className="mt-1 text-sm font-semibold leading-snug text-[#182044]">
                    {last.questionText}
                  </p>
                  <p className="mt-1.5 text-xs text-[#5638C4]">
                    {last.domain?.primaryDomain ?? "General"} ·{" "}
                    {last.understanding?.coreIntent ?? "Structured response"}
                  </p>
                </div>

                {Array.isArray(last.guidance?.talkingPoints) &&
                  last.guidance.talkingPoints.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-[#182044]">
                        Key talking points
                      </p>
                      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-5 text-[#4E5A7E]">
                        {last.guidance.talkingPoints
                          .slice(0, 6)
                          .map((t: string, i: number) => (
                            <li key={i}>{t}</li>
                          ))}
                      </ul>
                    </div>
                  )}

                {Array.isArray(last.guidance?.structure) &&
                  last.guidance.structure.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-[#182044]">
                        Suggested structure
                      </p>
                      <p className="mt-1 text-xs leading-5 text-[#4E5A7E]">
                        {last.guidance.structure.join(" → ")}
                      </p>
                    </div>
                  )}

                <div className="rounded-xl border border-[#E2E5EF] bg-[#F8F9FD] p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-[#182044]">
                    <CheckCircle2 size={13} className="text-emerald-600" />
                    <span>Evidence provenance</span>
                  </div>
                  <p className="mt-1 text-[#4E5A7E]">
                    Grounded: {String(last.provenance?.factsGrounded)} · Candidate
                    evidence: {(last.provenance?.candidateEvidenceIds ?? []).length}{" "}
                    · Memory: {(last.provenance?.memoryIds ?? []).length}
                  </p>
                </div>

                {Array.isArray(last.provenance?.assumptions) &&
                  last.provenance.assumptions.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      <span className="font-semibold">Assumptions:</span>{" "}
                      {last.provenance.assumptions.join(" ")}
                    </div>
                  )}

                {Array.isArray(last.followUps) && last.followUps.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-[#182044]">
                      Possible follow-ups
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-5 text-[#4E5A7E]">
                      {last.followUps.slice(0, 3).map((f: any, i: number) => (
                        <li key={i}>{f.questionText ?? String(f)}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {last.ai?.executed === false && last.ai?.unavailableReason && (
                  <div className="rounded-lg border border-[#E2E5EF] bg-slate-50 p-2.5 text-xs text-[#8891A9]">
                    AI generation: unavailable ({last.ai.unavailableReason})
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
