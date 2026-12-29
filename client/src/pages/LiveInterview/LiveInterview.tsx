import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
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
  Timer,
} from "lucide-react";

import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { friendlyErrorMessage } from "@/lib/errors";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import {
  MicrophoneCapture,
  type MicrophoneState,
} from "@/services/capture/microphoneCapture";
import type {
  CaptureSourceInfo,
  ScreenCaptureEvent,
} from "../../../../desktop/ipc/capture.ipc";

type ScreenCaptureUiState =
  | "idle"
  | "requesting"
  | "selecting"
  | "starting"
  | "capturing"
  | "paused"
  | "error";

interface GuidanceEvidence {
  readonly id: string;
  readonly source: string;
  readonly text: string;
  readonly verified?: boolean;
}

interface GuidancePayload {
  readonly questionId?: string;
  readonly questionText?: string;
  readonly domain?: { readonly primaryDomain?: string };
  readonly understanding?: { readonly coreIntent?: string };
  readonly guidance?: {
    readonly headline?: string;
    readonly talkingPoints?: readonly string[];
    readonly structure?: readonly string[];
    readonly cautions?: readonly string[];
  };
  readonly evidence?: readonly GuidanceEvidence[];
  readonly provenance?: {
    readonly factsGrounded?: boolean;
    readonly candidateEvidenceIds?: readonly string[];
    readonly memoryIds?: readonly string[];
    readonly assumptions?: readonly string[];
  };
  readonly followUps?: readonly { readonly questionText?: string }[];
  readonly ai?: { readonly executed?: boolean; readonly unavailableReason?: string };
}

interface RuntimeState {
  readonly status?: string;
  readonly mode?: string;
  readonly lastGuidance?: GuidancePayload;
  readonly notes?: string;
}

interface TranscriptEntry {
  readonly id: string;
  readonly text: string;
  readonly source: "typed" | "voice_transcript" | "screen_context";
  readonly at: number;
  readonly guidance: GuidancePayload;
}

type SessionStatus = "idle" | "active" | "paused" | "completed" | "error";

function statusPresentation(status: SessionStatus): {
  label: string;
  dot: string;
  pill: string;
} {
  switch (status) {
    case "active":
      return {
        label: "Live",
        dot: "bg-success animate-pulse",
        pill: "border-[#cfe9dc] bg-success-surface text-success",
      };
    case "paused":
      return {
        label: "Paused",
        dot: "bg-warning",
        pill: "border-[#f0dfb4] bg-warning-surface text-warning",
      };
    case "completed":
      return {
        label: "Completed",
        dot: "bg-ink-faint",
        pill: "border-line bg-surface-soft text-ink-soft",
      };
    case "error":
      return {
        label: "Unavailable",
        dot: "bg-danger",
        pill: "border-[#f2d3d3] bg-danger-surface text-danger",
      };
    default:
      return {
        label: "Not started",
        dot: "bg-ink-faint",
        pill: "border-line bg-surface-soft text-ink-soft",
      };
  }
}

function formatTime(value: number): string {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function LiveInterview() {
  const [params] = useSearchParams();
  const initialSessionId = params.get("sessionId") ?? "";

  const [sessionId, setSessionId] = useState(initialSessionId);
  const [runtimeState, setRuntimeState] = useState<RuntimeState>();
  const [entries, setEntries] = useState<readonly TranscriptEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState("");
  const [notesStatus, setNotesStatus] = useState<string>();
  const [savingNotes, setSavingNotes] = useState(false);

  const [micState, setMicState] = useState<MicrophoneState>("idle");
  const [audioError, setAudioError] = useState<string>();
  const [allowCloudTranscription, setAllowCloudTranscription] = useState(false);
  const [transcriptionProvider, setTranscriptionProvider] = useState<string>();
  const captureRef = useRef<MicrophoneCapture | null>(null);
  const audioActive = micState === "listening" || micState === "paused";

  const [screenState, setScreenState] = useState<ScreenCaptureUiState>("idle");
  const [screenError, setScreenError] = useState<string>();
  const [screenSources, setScreenSources] = useState<readonly CaptureSourceInfo[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [lastScreenOcr, setLastScreenOcr] = useState<string>();
  const captureSessionRef = useRef<string | null>(null);
  const screenActive = screenState === "capturing" || screenState === "paused";
  const screenStatus = useMemo(() => {
    switch (screenState) {
      case "requesting":
        return "Requesting screen capture permission from your operating system...";
      case "selecting":
        return screenSources.length > 0
          ? "Choose the screen or window to share, then press Share selected source."
          : "No screens or windows are available to share.";
      case "starting":
        return "Starting local screen sampling and text recognition...";
      case "capturing":
        return lastScreenOcr
          ? `Active. Last recognized text: "${lastScreenOcr.slice(0, 140)}${lastScreenOcr.length > 140 ? "..." : ""}" Frames stay on this device and are not saved.`
          : "Active. Looking for readable text on the selected source. Frames stay on this device and are not saved.";
      case "paused":
        return "Screen context is paused. Resume to continue reading the shared source.";
      case "error":
        return screenError ?? "Screen context is unavailable.";
      default:
        return "Off. Screen context starts only after you choose a screen or window and confirm sharing.";
    }
  }, [screenState, screenSources.length, screenError, lastScreenOcr]);

  const requestCounter = useRef(0);

  const runtime = window.veyra?.runtime;
  const audioRuntime = window.veyra?.audioRuntime;
  const screenCapture = window.veyra?.capture;

  const refresh = useCallback(async (id: string) => {
    if (!runtime?.getState || !id) return;
    const result = await runtime.getState({ sessionId: id });
    if (result?.success) setRuntimeState(result.data as RuntimeState);
  }, [runtime]);

  const audioStatus = useMemo(() => {
    switch (micState) {
      case "requesting-permission":
        return "Waiting for microphone permission...";
      case "starting":
        return "Starting microphone and preparing transcription...";
      case "listening":
        return transcriptionProvider
          ? `Listening. Transcribing with ${transcriptionProvider}. Audio chunks are processed immediately and are not saved.`
          : "Listening. Audio chunks are sent to the configured transcription provider and are not saved.";
      case "paused":
        return "Microphone capture is paused. Resume to continue transcribing.";
      case "stopping":
        return "Stopping microphone capture...";
      case "stopped":
        return "Microphone capture stopped by you.";
      case "error":
        return audioError ?? "Microphone capture is unavailable.";
      default:
        return "Off. Microphone capture starts only when you press Start microphone.";
    }
  }, [micState, transcriptionProvider, audioError]);

  const sessionStatus = useMemo<SessionStatus>(() => {
    if (!runtime) return "error";
    if (!sessionId) return "idle";
    const value = runtimeState?.status;
    if (value === "active" || value === "paused" || value === "completed") return value;
    if (value === "error") return "error";
    return "idle";
  }, [runtime, sessionId, runtimeState?.status]);

  const canAnalyze = Boolean(sessionId) && sessionStatus === "active" && !busy;
  const selectedEntry = entries.find((entry) => entry.id === selectedId) ?? entries[0];
  const guidance = selectedEntry?.guidance ?? runtimeState?.lastGuidance;

  useEffect(() => {
    if (!initialSessionId) return;
    let active = true;
    void (async () => {
      try {
        if (!runtime?.getState) return;
        const result = await runtime.getState({ sessionId: initialSessionId });
        if (!active || !result.success || !result.data) return;
        const state = result.data as RuntimeState;
        setRuntimeState(state);
        setNotes(state.notes ?? "");
        if (state.lastGuidance) {
          const entry: TranscriptEntry = {
            id: `state-${initialSessionId}`,
            text: state.lastGuidance.questionText ?? "Restored question",
            source: "typed",
            at: Date.now(),
            guidance: state.lastGuidance,
          };
          setEntries([entry]);
          setSelectedId(entry.id);
        }
      } catch {
        // The page still offers a fresh session if restoration fails.
      }
    })();
    return () => {
      active = false;
    };
  }, [initialSessionId, runtime]);

  useEffect(() => {
    if (!runtime || !audioRuntime || !sessionId) return;
    let active = true;
    const unsubscribe = audioRuntime.onEvent((event) => {
      if (!active || event.sessionId !== sessionId) return;
      if (event.type === "transcript") {
        const text = event.segment.text?.trim();
        if (!text) return;
        const entry: TranscriptEntry = {
          id: event.segment.id || `voice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          text,
          source: "voice_transcript",
          at: event.segment.endedAt || Date.now(),
          guidance: (event.result ?? undefined) as GuidancePayload,
        };
        setEntries((current) =>
          current.some((item) => item.id === entry.id) ? current : [entry, ...current],
        );
        setSelectedId(entry.id);
        void refresh(sessionId);
      } else if (event.type === "state") {
        if (event.state?.provider) {
          setTranscriptionProvider(event.state.provider);
        }
        const activeCapture = captureRef.current;
        if (activeCapture && event.state) {
          void activeCapture.applyRemoteState({
            isRunning: event.state.isRunning,
            isPaused: event.state.isPaused,
          });
        } else if (event.state?.isPaused) {
          setMicState((current) =>
            current === "listening" ? "paused" : current,
          );
        }
      } else if (event.type === "error") {
        setAudioError(event.message);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [sessionId, runtime, audioRuntime, refresh]);

  useEffect(() => {
    if (!screenCapture || !sessionId) return;
    let active = true;
    const unsubscribe = screenCapture.onEvent((event: ScreenCaptureEvent) => {
      if (!active) return;
      const currentCaptureId = captureSessionRef.current;
      const matchesCurrent =
        currentCaptureId !== null && event.sessionId === currentCaptureId;
      const pendingCurrent =
        currentCaptureId === null && event.runtimeSessionId === sessionId;
      if (!matchesCurrent && !pendingCurrent) return;
      if (event.runtimeSessionId && event.runtimeSessionId !== sessionId) return;

      if (event.type === "state" && event.state) {
        if (event.state === "capturing") {
          setScreenState("capturing");
        } else if (event.state === "paused") {
          setScreenState("paused");
        } else if (event.state === "error") {
          setScreenState("error");
          setScreenError(
            event.message ?? "Screen context stopped because of an error.",
          );
        } else if (event.state === "stopped") {
          if (captureSessionRef.current === event.sessionId) {
            captureSessionRef.current = null;
            setScreenState("idle");
          }
        }
      } else if (event.type === "error") {
        setScreenError(event.message ?? "Screen context reported an error.");
        if (event.state === "error") setScreenState("error");
      } else if (event.type === "ocr" && event.ocr) {
        setLastScreenOcr(event.ocr.text);
        if (event.ocr.submitted) {
          const result = event.result as GuidancePayload | undefined;
          if (result?.questionText) {
            const entryId = `screen-${result.questionId ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`}`;
            const entry: TranscriptEntry = {
              id: entryId,
              text: result.questionText,
              source: "screen_context",
              at: Date.now(),
              guidance: result,
            };
            setEntries((current) =>
              current.some((item) => item.id === entryId)
                ? current
                : [entry, ...current],
            );
            setSelectedId(entryId);
          }
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [sessionId, screenCapture]);

  useEffect(
    () => () => {
      const capture = captureRef.current;
      captureRef.current = null;
      if (capture) {
        void capture.dispose().catch(() => undefined);
      }
      const captureSessionId = captureSessionRef.current;
      captureSessionRef.current = null;
      if (captureSessionId && window.veyra?.capture) {
        void window.veyra.capture
          .stop({ sessionId: captureSessionId })
          .catch(() => undefined);
      }
    },
    [],
  );

  const createSession = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!runtime) throw new Error("The interview runtime is available in VEYRA Desktop only.");
      await stopScreenCapture();
      if (captureRef.current) {
        await stopMicrophone();
      }
      const created = await runtime.createSession({
        mode: "live",
        targetRole: "Interview Candidate",
        interviewType: "mixed",
        domain: "general_employment",
      });
      const newSessionId = created?.data?.sessionId;
      if (!created?.success || typeof newSessionId !== "string") {
        throw new Error(created?.error?.message ?? "Could not create a live session.");
      }
      const started = await runtime.startSession({ sessionId: newSessionId });
      if (!started?.success) {
        throw new Error(started?.error?.message ?? "The live session could not be started.");
      }
      setSessionId(newSessionId);
      setEntries([]);
      setSelectedId(undefined);
      setRuntimeState({ status: started.data?.status ?? "active", mode: "live" });
      setMicState("idle");
      setAudioError(undefined);
      setTranscriptionProvider(undefined);
      setScreenState("idle");
      setScreenError(undefined);
      setScreenSources([]);
      setSelectedSourceId("");
      setLastScreenOcr(undefined);
      setNotes("");
      setNotesStatus(undefined);
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "VEYRA could not start the live session. Try again from Interview setup."));
      setSessionStatusError();
    } finally {
      setBusy(false);
    }
  };

  const setSessionStatusError = () => setRuntimeState((current) => ({ ...current, status: "error" }));

  const submitQuestion = async (source: TranscriptEntry["source"]) => {
    const text = input.trim();
    if (!sessionId || !text || !canAnalyze) return;
    const requestId = ++requestCounter.current;
    setBusy(true);
    setError(undefined);
    try {
      if (!runtime) throw new Error("The interview runtime is unavailable.");
      const result = await runtime.processQuestion({
        sessionId,
        text,
        source,
        generateAI: false,
      });
      if (!result?.success || !result.data) {
        throw new Error(result?.error?.message ?? "The question could not be analysed.");
      }
      if (requestId !== requestCounter.current) return;
      const payload = result.data as GuidancePayload;
      const entry: TranscriptEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text,
        source,
        at: Date.now(),
        guidance: payload,
      };
      setEntries((current) => [entry, ...current]);
      setSelectedId(entry.id);
      setInput("");
      await refresh(sessionId);
    } catch (cause) {
      if (requestId === requestCounter.current) {
        setError(friendlyErrorMessage(cause, "VEYRA could not analyse that question. Check your provider setup and try again."));
      }
    } finally {
      if (requestId === requestCounter.current) setBusy(false);
    }
  };

  const changeStatus = async (action: "pause" | "resume" | "stop") => {
    if (!sessionId || !runtime) return;
    setError(undefined);
    try {
      const operation =
        action === "pause"
          ? runtime.pauseSession
          : action === "resume"
            ? runtime.resumeSession
            : runtime.completeSession;
      const result = await operation({ sessionId });
      if (!result?.success) {
        throw new Error(result?.error?.message ?? "The session state could not be updated.");
      }
      const capture = captureRef.current;
      if (capture) {
        if (action === "pause" && micState === "listening") {
          await capture.pause();
        } else if (action === "resume" && micState === "paused") {
          await capture.resume();
        } else if (action === "stop") {
          await capture.stop();
        }
      }
      const activeScreenCapture = captureSessionRef.current;
      if (screenCapture && activeScreenCapture) {
        if (action === "pause" && screenState === "capturing") {
          await screenCapture.pause({ sessionId: activeScreenCapture });
        } else if (action === "resume" && screenState === "paused") {
          await screenCapture.resume({ sessionId: activeScreenCapture });
        } else if (action === "stop") {
          await stopScreenCapture();
        }
      }
      await refresh(sessionId);
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "VEYRA could not update the session state. Try again."));
    }
  };

  const saveNotes = async () => {
    if (!runtime || !sessionId || savingNotes) return;
    if (!runtime.updateNotes) {
      setNotesStatus("Saving notes is unavailable in this build.");
      return;
    }
    setSavingNotes(true);
    setNotesStatus(undefined);
    try {
      const result = await runtime.updateNotes({ sessionId, notes });
      if (!result?.success) {
        throw new Error(result?.error?.message ?? "Notes could not be saved.");
      }
      setRuntimeState((current) => ({
        ...(current ?? {}),
        notes: (result.data as RuntimeState | undefined)?.notes ?? notes.trim(),
      }));
      setNotesStatus("Notes saved on this device and included in session guidance.");
    } catch (cause) {
      setNotesStatus(
        friendlyErrorMessage(cause, "VEYRA could not save these notes. Your text remains in the box."),
      );
    } finally {
      setSavingNotes(false);
    }
  };

  const openOverlay = async () => {
    setError(undefined);
    try {
      if (!window.veyra?.overlay?.show) {
        throw new Error("The floating overlay is available in VEYRA Desktop only.");
      }
      const result = await window.veyra.overlay.show(sessionId ? { sessionId } : undefined);
      if (!result.success) {
        throw new Error(result.error?.message ?? "The overlay could not be opened.");
      }
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "The floating overlay could not be opened. Try again."));
    }
  };

  const startMicrophone = async () => {
    if (!window.veyra?.audio || !audioRuntime) {
      setAudioError("Microphone capture is available in VEYRA Desktop only.");
      setMicState("error");
      return;
    }
    if (!sessionId) {
      setAudioError("Create a live session before starting the microphone.");
      setMicState("error");
      return;
    }
    setAudioError(undefined);
    setTranscriptionProvider(undefined);
    try {
      const capture = new MicrophoneCapture({
        sessionId,
        consentGiven: allowCloudTranscription,
        onStateChange: (state) => setMicState(state),
        onError: (captureError) => {
          setAudioError(captureError.message);
          if (captureError.code === "device-disconnected") {
            captureRef.current = null;
          }
        },
      });
      captureRef.current = capture;
      await capture.start();
    } catch (cause) {
      captureRef.current = null;
      const message = friendlyErrorMessage(
        cause,
        "Microphone capture could not start. Check microphone permissions and try again.",
      );
      setAudioError(message);
      setMicState("error");
    }
  };

  const stopMicrophone = async () => {
    const capture = captureRef.current;
    captureRef.current = null;
    if (!capture) {
      setMicState("stopped");
      return;
    }
    try {
      await capture.stop();
    } catch {
      // Capture.stop cleans up locally and reports the resulting state.
    } finally {
      setMicState("stopped");
    }
  };

  const pauseMicrophone = async () => {
    const capture = captureRef.current;
    if (!capture) return;
    await capture.pause();
  };

  const resumeMicrophone = async () => {
    const capture = captureRef.current;
    if (!capture) return;
    await capture.resume();
  };

  const requestScreenAccess = async () => {
    if (!screenCapture) {
      setScreenState("error");
      setScreenError("Screen context is available in VEYRA Desktop only.");
      return;
    }
    if (!sessionId) {
      setScreenState("error");
      setScreenError("Create a live session before starting screen context.");
      return;
    }
    if (sessionStatus !== "active") {
      setScreenState("error");
      setScreenError("Resume or start the interview session before turning on screen context.");
      return;
    }
    setScreenError(undefined);
    setScreenState("requesting");
    try {
      const permission = await screenCapture.requestPermission();
      if (!permission.success) {
        throw new Error(
          permission.error?.message ?? "Screen capture permission could not be requested.",
        );
      }
      if (permission.data?.permission.screen === "denied") {
        throw new Error(
          "Screen capture permission is denied by the operating system. Allow screen recording for VEYRA in system settings, then try again.",
        );
      }
      const listed = await screenCapture.listSources();
      if (!listed.success) {
        throw new Error(
          listed.error?.message ?? "Screens and windows could not be listed.",
        );
      }
      const sources = listed.data?.sources ?? [];
      if (sources.length === 0) {
        throw new Error("No screens or windows are available to share.");
      }
      setScreenSources(sources);
      setSelectedSourceId(
        sources.find((source) => source.type === "screen")?.id ?? sources[0]!.id,
      );
      setScreenState("selecting");
    } catch (cause) {
      setScreenState("error");
      setScreenError(
        friendlyErrorMessage(
          cause,
          "Screen capture could not be set up. Check your operating system permissions and try again.",
        ),
      );
    }
  };

  const startScreenCapture = async () => {
    if (
      !screenCapture ||
      !sessionId ||
      !selectedSourceId ||
      screenState === "starting" ||
      screenState === "capturing"
    ) {
      return;
    }
    setScreenError(undefined);
    setScreenState("starting");
    try {
      const started = await screenCapture.start({
        sourceId: selectedSourceId,
        runtimeSessionId: sessionId,
      });
      if (!started.success || !started.data?.session) {
        throw new Error(
          started.error?.message ?? "Screen context could not be started.",
        );
      }
      captureSessionRef.current = started.data.session.sessionId;
      setLastScreenOcr(undefined);
      setScreenState("capturing");
    } catch (cause) {
      captureSessionRef.current = null;
      setScreenState("error");
      setScreenError(
        friendlyErrorMessage(
          cause,
          "Screen context could not be started. Check screen permissions and try again.",
        ),
      );
    }
  };

  const pauseScreenCapture = async () => {
    const id = captureSessionRef.current;
    if (!screenCapture || !id) return;
    setScreenError(undefined);
    try {
      const result = await screenCapture.pause({ sessionId: id });
      if (!result.success) {
        throw new Error(result.error?.message ?? "Screen context could not be paused.");
      }
      setScreenState("paused");
    } catch (cause) {
      setScreenError(
        friendlyErrorMessage(cause, "Screen context could not be paused."),
      );
    }
  };

  const resumeScreenCapture = async () => {
    const id = captureSessionRef.current;
    if (!screenCapture || !id) return;
    setScreenError(undefined);
    try {
      const result = await screenCapture.resume({ sessionId: id });
      if (!result.success) {
        throw new Error(result.error?.message ?? "Screen context could not be resumed.");
      }
      setScreenState("capturing");
    } catch (cause) {
      setScreenError(
        friendlyErrorMessage(cause, "Screen context could not be resumed."),
      );
    }
  };

  const stopScreenCapture = async () => {
    const id = captureSessionRef.current;
    captureSessionRef.current = null;
    if (screenCapture && id) {
      try {
        await screenCapture.stop({ sessionId: id });
      } catch {
        // Stopping locally still releases the microphone/screen indicator.
      }
    }
    setScreenState("idle");
    setScreenError(undefined);
    setLastScreenOcr(undefined);
  };

  const cancelScreenSelection = () => {
    setScreenSources([]);
    setSelectedSourceId("");
    setScreenError(undefined);
    setScreenState("idle");
  };

  const presentation = statusPresentation(sessionStatus);

  return (
    <PageContainer className="space-y-5 py-6 sm:py-7">
      <PageHeader
        eyebrow="Interview workspace"
        title="Live copilot"
        description="Context and grounded guidance during an interview. Microphone and screen access stay off until you explicitly start them."
        actions={
          <>
            <Link to="/interview/setup">
              <Button variant="outline">
                <Sliders size={14} /> Setup
              </Button>
            </Link>
            <Button variant="outline" onClick={() => void openOverlay()}>
              <Layers size={14} /> Overlay
            </Button>
            <Button onClick={() => void createSession()} loading={busy && !sessionId} disabled={Boolean(sessionId) && sessionStatus === "active"}>
              <Sparkles size={14} /> New live session
            </Button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#f2d3d3] bg-danger-surface px-4 py-3 text-sm text-danger"
        >
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" className="text-xs font-semibold underline" onClick={() => setError(undefined)}>
            Dismiss
          </button>
        </div>
      )}

      {!sessionId ? (
        <Card className="overflow-hidden">
          <div className="grid gap-6 p-6 sm:p-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
            <div>
              <p className="veyra-eyebrow">Before you begin</p>
              <h2 className="mt-2 text-xl font-semibold tracking-[-0.02em] text-ink">
                Start a session when you are ready
              </h2>
              <p className="mt-2 max-w-xl text-sm leading-6 text-ink-soft">
                A live session keeps a transcript of the questions you submit and grounds each answer in the
                context you have added. Nothing is captured from your microphone or screen until you turn it
                on below.
              </p>
              <div className="mt-5 flex flex-wrap gap-2.5">
                <Button onClick={() => void createSession()} loading={busy}>
                  <Sparkles size={15} /> Start live session
                </Button>
                <Link to="/preparation">
                  <Button variant="outline">Prepare context first</Button>
                </Link>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-surface-soft p-4">
              <p className="text-xs font-semibold text-ink">What starts with a session</p>
              <ul className="mt-2.5 space-y-2 text-xs leading-5 text-ink-soft">
                <li className="flex gap-2">
                  <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />
                  A local session record for the questions you submit.
                </li>
                <li className="flex gap-2">
                  <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />
                  Guidance that cites candidate evidence separately from suggestions.
                </li>
                <li className="flex gap-2">
                  <EyeOff size={14} className="mt-0.5 shrink-0 text-ink-faint" />
                  No microphone, screen or cloud request until you start it.
                </li>
              </ul>
            </div>
          </div>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
              <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${presentation.pill}`}>
                <span className={`h-2 w-2 rounded-full ${presentation.dot}`} />
                {presentation.label}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">Session workspace</p>
                <p className="truncate font-mono text-[11px] text-ink-faint">
                  {sessionId} · mode {runtimeState?.mode ?? "live"}
                </p>
              </div>

              {screenActive && (
                <span
                  role="status"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    screenState === "paused"
                      ? "border-[#f0dfb4] bg-warning-surface text-warning"
                      : "border-[#cfe9dc] bg-success-surface text-success"
                  }`}
                >
                  <Monitor size={12} />
                  {screenState === "paused" ? "Screen paused" : "Screen capture active"}
                </span>
              )}

              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={audioActive ? "secondary" : "outline"}
                  onClick={() =>
                    void (audioActive ||
                    micState === "requesting-permission" ||
                    micState === "starting"
                      ? stopMicrophone()
                      : startMicrophone())
                  }
                  disabled={
                    sessionStatus === "completed" ||
                    micState === "requesting-permission" ||
                    micState === "starting" ||
                    micState === "stopping"
                  }
                >
                  {audioActive ? <MicOff size={14} /> : <Mic size={14} />}
                  {audioActive || micState === "starting" ? "Stop microphone" : "Start microphone"}
                </Button>
                {audioActive && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void (micState === "paused"
                        ? resumeMicrophone()
                        : pauseMicrophone())
                    }
                  >
                    {micState === "paused" ? <Play size={14} /> : <Pause size={14} />}
                    {micState === "paused" ? "Resume mic" : "Pause mic"}
                  </Button>
                )}
                <div aria-hidden="true" className="mx-1 hidden h-7 w-px bg-line sm:block" />
                {sessionStatus === "paused" ? (
                  <Button size="sm" variant="outline" onClick={() => void changeStatus("resume")}>
                    <Play size={14} /> Resume
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void changeStatus("pause")}
                    disabled={sessionStatus !== "active"}
                  >
                    <Pause size={14} /> Pause
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void changeStatus("stop")}
                  disabled={sessionStatus === "completed"}
                  className="border-[#f2d3d3] text-danger hover:border-[#e9bcbc] hover:bg-danger-surface"
                >
                  <Square size={13} /> Stop
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_430px]">
            <div className="space-y-4">
              <Card className="flex min-h-[420px] flex-col">
                <CardHeader className="flex-row items-center justify-between gap-3 border-b border-line">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">Transcript</h2>
                    <p className="mt-0.5 text-xs text-ink-faint">
                      {entries.length === 0
                        ? "Questions you submit appear here in order."
                        : `${entries.length} question${entries.length === 1 ? "" : "s"} in this session`}
                    </p>
                  </div>
                  {entries.length > 0 && <Badge variant="default" className="border-brand-line bg-brand-soft text-brand-strong">Typed context</Badge>}
                </CardHeader>

                <CardContent className="min-h-0 flex-1 p-0">
                  <div className="min-h-[220px] px-4 py-3">
                    {entries.length === 0 ? (
                      <div className="grid h-full min-h-[200px] place-items-center rounded-xl border border-dashed border-line bg-surface-soft px-4 text-center">
                        <div>
                          <Timer size={20} className="mx-auto text-ink-faint" />
                          <p className="mt-2 text-sm font-medium text-ink">Waiting for the first question</p>
                          <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-ink-faint">
                            Type or paste a question below. You can also submit a transcript segment once your
                            transcription source is connected.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <ul className="space-y-2">
                        {entries.map((entry) => {
                          const active = selectedEntry?.id === entry.id;
                          return (
                            <li key={entry.id}>
                              <button
                                type="button"
                                onClick={() => setSelectedId(entry.id)}
                                className={`w-full rounded-xl border px-3.5 py-3 text-left transition-colors ${
                                  active
                                    ? "border-brand-line bg-brand-soft/70"
                                    : "border-line bg-surface hover:border-line-strong hover:bg-surface-soft"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-3">
                                  <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-ink-faint">
                                    {entry.source === "voice_transcript"
                                      ? "Transcript"
                                      : entry.source === "screen_context"
                                        ? "Screen context"
                                        : "Typed"}
                                  </span>
                                  <span className="text-[10px] tabular-nums text-ink-faint">
                                    {formatTime(entry.at)}
                                  </span>
                                </div>
                                <p className="mt-1 line-clamp-2 text-sm font-medium leading-5 text-ink">
                                  {entry.text}
                                </p>
                                <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-brand-strong">
                                  View guidance <ChevronRight size={12} />
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div className="border-t border-line p-4">
                    <label htmlFor="live-question-input" className="veyra-label">
                      Question or transcript segment
                    </label>
                    <textarea
                      id="live-question-input"
                      className="veyra-input mt-2 min-h-[96px] resize-y px-3.5 py-2.5"
                      value={input}
                      onChange={(event) => setInput(event.target.value)}
                      onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                          event.preventDefault();
                          void submitQuestion("typed");
                        }
                      }}
                      placeholder={
                        sessionStatus === "active"
                          ? "Type or paste what the interviewer asked…"
                          : sessionStatus === "paused"
                            ? "Resume the session to analyse another question."
                            : "This session has ended."
                      }
                      disabled={sessionStatus !== "active" || busy}
                    />
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button onClick={() => void submitQuestion("typed")} disabled={!canAnalyze || !input.trim()}>
                        <Send size={14} /> Analyze question
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => void submitQuestion("voice_transcript")}
                        disabled={!canAnalyze || !input.trim()}
                      >
                        Analyze as transcript
                      </Button>
                      <span className="ml-auto hidden text-[11px] text-ink-faint sm:block">
                        Ctrl / ⌘ + Enter to analyse
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <CaptureTile
                    active={audioActive}
                    icon={Mic}
                    title="Microphone"
                    badge={
                      micState === "paused"
                        ? "Paused"
                        : audioActive
                          ? "Listening"
                          : micState === "error"
                            ? "Unavailable"
                            : "Off"
                    }
                    detail={audioStatus}
                  />
                  <label className="flex items-start gap-2 rounded-xl border border-line bg-surface-soft px-3 py-2 text-[11px] leading-4 text-ink-soft">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={allowCloudTranscription}
                      onChange={(event) => setAllowCloudTranscription(event.target.checked)}
                      disabled={audioActive || micState === "starting" || micState === "requesting-permission"}
                    />
                    <span>
                      Allow cloud transcription if a cloud speech-to-text provider is configured.
                      Local Whisper is used first when installed. Without this consent, audio never leaves this device.
                    </span>
                  </label>
                </div>
                <div className="space-y-2">
                  <CaptureTile
                    active={screenActive}
                    icon={Monitor}
                    title="Screen context"
                    badge={
                      screenState === "paused"
                        ? "Paused"
                        : screenState === "capturing"
                          ? "Capturing"
                          : screenState === "error"
                            ? "Unavailable"
                            : screenState === "selecting"
                              ? "Choose source"
                              : screenState === "requesting" || screenState === "starting"
                                ? "Starting"
                                : "Off"
                    }
                    detail={screenStatus}
                  />
                  {screenState === "selecting" ? (
                    <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                      <label htmlFor="screen-source-select" className="veyra-label">
                        Screen or window to share
                      </label>
                      <select
                        id="screen-source-select"
                        className="veyra-input"
                        value={selectedSourceId}
                        onChange={(event) => setSelectedSourceId(event.target.value)}
                      >
                        {screenSources.map((source) => (
                          <option key={source.id} value={source.id}>
                            {source.type === "screen" ? "Screen" : "Window"}: {source.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          onClick={() => void startScreenCapture()}
                          disabled={!selectedSourceId}
                        >
                          <Monitor size={14} /> Share selected source
                        </Button>
                        <Button size="sm" variant="outline" onClick={cancelScreenSelection}>
                          Cancel
                        </Button>
                      </div>
                      <p className="text-[11px] leading-4 text-ink-faint">
                        Only the source you choose is sampled. Raw frames stay in memory on this device, are
                        never saved to disk, and are not sent to the cloud.
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {!screenActive &&
                        (screenState === "idle" || screenState === "error") && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void requestScreenAccess()}
                            disabled={sessionStatus !== "active"}
                          >
                            <Monitor size={14} />
                            {screenState === "error"
                              ? "Try screen context again"
                              : "Set up screen context"}
                          </Button>
                        )}
                      {screenState === "requesting" && (
                        <Button size="sm" variant="outline" disabled>
                          Requesting screen access...
                        </Button>
                      )}
                      {screenState === "starting" && (
                        <Button size="sm" variant="outline" disabled>
                          Starting screen context...
                        </Button>
                      )}
                      {screenActive && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void (screenState === "paused"
                                ? resumeScreenCapture()
                                : pauseScreenCapture())
                            }
                          >
                            {screenState === "paused" ? (
                              <Play size={14} />
                            ) : (
                              <Pause size={14} />
                            )}
                            {screenState === "paused" ? "Resume screen" : "Pause screen"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void stopScreenCapture()}
                          >
                            <Square size={13} /> Stop screen
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                  {screenState === "error" && screenError && (
                    <p role="alert" className="text-[11px] leading-4 text-danger">
                      {screenError}
                    </p>
                  )}
                </div>
              </div>

              <Card>
                <CardHeader className="border-b border-line">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink">Interview notes</h2>
                    <span className="text-[11px] text-ink-faint">Local to this session</span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2 p-4">
                  <label htmlFor="live-notes" className="veyra-label">
                    Notes, reminders, or details from the interviewer
                  </label>
                  <textarea
                    id="live-notes"
                    className="veyra-input min-h-[88px] resize-y px-3 py-2 text-sm"
                    value={notes}
                    onChange={(event) => {
                      setNotes(event.target.value);
                      if (notesStatus) setNotesStatus(undefined);
                    }}
                    maxLength={8000}
                    placeholder="e.g. Role focus, interviewer names, constraints mentioned, or points to include."
                    disabled={!sessionId}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void saveNotes()}
                      disabled={!sessionId || savingNotes}
                    >
                      {savingNotes ? "Saving..." : "Save notes"}
                    </Button>
                    {notesStatus && (
                      <span role="status" className="text-[11px] leading-4 text-ink-soft">
                        {notesStatus}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] leading-4 text-ink-faint">
                    Saved notes stay on this device and are included as context when VEYRA analyses questions in
                    this session.
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card className="min-h-[420px]">
              <CardHeader className="flex-row items-center justify-between gap-3 border-b border-line">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={16} className="text-brand-strong" />
                  <h2 className="text-sm font-semibold text-ink">Grounded guidance</h2>
                </div>
                {guidance?.provenance?.factsGrounded !== undefined && (
                  <Badge variant={guidance.provenance.factsGrounded ? "success" : "warning"}>
                    {guidance.provenance.factsGrounded ? "Grounded" : "Check sources"}
                  </Badge>
                )}
              </CardHeader>
              <CardContent className="p-4">
                {!guidance ? (
                  <div className="rounded-xl border border-dashed border-line bg-surface-soft p-5 text-center">
                    <Sparkles size={18} className="mx-auto text-ink-faint" />
                    <p className="mt-2 text-sm font-medium text-ink">No question analysed yet</p>
                    <p className="mt-1.5 text-xs leading-5 text-ink-faint">
                      Submit a question to see the detected domain, suggested structure and the evidence that
                      supports each point. Candidate facts are never invented.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4 text-sm">
                    <div className="rounded-xl border border-brand-line bg-brand-soft/60 p-3.5">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-brand-strong">
                        Detected question
                      </p>
                      <p className="mt-1 font-semibold leading-snug text-ink">{guidance.questionText}</p>
                      <p className="mt-1.5 text-xs text-brand-strong">
                        {guidance.domain?.primaryDomain ?? "General"} ·{" "}
                        {guidance.understanding?.coreIntent ?? "Structured response"}
                      </p>
                    </div>

                    {guidance.guidance?.headline && (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                          Direction
                        </p>
                        <p className="mt-1 text-sm font-medium leading-6 text-ink">{guidance.guidance.headline}</p>
                      </div>
                    )}

                    {guidance.guidance?.structure && guidance.guidance.structure.length > 0 && (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                          Suggested structure
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {guidance.guidance.structure.map((step, index) => (
                            <span key={`${step}-${index}`} className="inline-flex items-center gap-1.5">
                              {index > 0 && <ChevronRight size={12} className="text-ink-faint" />}
                              <span className="rounded-md border border-line bg-surface-soft px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                                {step}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {guidance.guidance?.talkingPoints && guidance.guidance.talkingPoints.length > 0 && (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                          Talking points
                        </p>
                        <ul className="mt-1.5 space-y-1.5">
                          {guidance.guidance.talkingPoints.slice(0, 6).map((point, index) => (
                            <li key={`${point}-${index}`} className="flex gap-2 text-xs leading-5 text-ink-soft">
                              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-brand" />
                              <span>{point}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {guidance.evidence && guidance.evidence.length > 0 && (
                      <div className="rounded-xl border border-line bg-surface-soft p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                          Candidate evidence
                        </p>
                        <ul className="mt-1.5 space-y-2">
                          {guidance.evidence.slice(0, 5).map((item) => (
                            <li key={item.id} className="text-xs leading-5 text-ink-soft">
                              <span className={item.verified ? "font-semibold text-success" : "font-semibold text-brand-strong"}>
                                {item.source}
                                {item.verified ? " · confirmed" : " · suggested"}:
                              </span>{" "}
                              {item.text}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="rounded-xl border border-line p-3 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-ink">
                        <CheckCircle2 size={13} className="text-success" />
                        Evidence provenance
                      </div>
                      <p className="mt-1 text-ink-soft">
                        Grounded: {guidance.provenance?.factsGrounded ? "yes" : "no"} · Evidence:{" "}
                        {guidance.provenance?.candidateEvidenceIds?.length ?? guidance.evidence?.length ?? 0} ·
                        Memory: {guidance.provenance?.memoryIds?.length ?? 0}
                      </p>
                    </div>

                    {guidance.provenance?.assumptions && guidance.provenance.assumptions.length > 0 && (
                      <div className="rounded-xl border border-[#f0dfb4] bg-warning-surface p-3 text-xs leading-5 text-warning">
                        <p className="font-semibold">Assumptions to verify</p>
                        <ul className="mt-1 list-disc space-y-1 pl-4">
                          {guidance.provenance.assumptions.map((assumption) => (
                            <li key={assumption}>{assumption}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {guidance.guidance?.cautions && guidance.guidance.cautions.length > 0 && (
                      <div className="rounded-xl border border-[#f0dfb4] bg-warning-surface p-3 text-xs leading-5 text-warning">
                        <p className="font-semibold">Keep in mind</p>
                        <ul className="mt-1 list-disc space-y-1 pl-4">
                          {guidance.guidance.cautions.slice(0, 3).map((caution) => (
                            <li key={caution}>{caution}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {guidance.followUps && guidance.followUps.length > 0 && (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                          Possible follow-up
                        </p>
                        <ul className="mt-1.5 space-y-1 text-xs leading-5 text-ink-soft">
                          {guidance.followUps.slice(0, 3).map((followUp, index) => (
                            <li key={`${followUp.questionText}-${index}`}>{followUp.questionText}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {guidance.ai?.executed === false && guidance.ai.unavailableReason && (
                      <p className="rounded-lg border border-line bg-surface-soft p-2.5 text-[11px] text-ink-faint">
                        AI generation is unavailable: {guidance.ai.unavailableReason}
                      </p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <section
            aria-label="Private overlay information"
            className="flex flex-col gap-3 rounded-2xl border border-brand-line bg-surface-tint px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-brand-line bg-surface text-brand-strong">
                <EyeOff size={17} />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Private overlay</h2>
                  <Badge variant="default" className="border-brand-line bg-brand-soft text-brand-strong">OS and app dependent</Badge>
                </div>
                <p className="mt-1 max-w-3xl text-xs leading-5 text-ink-soft">
                  Keep the workspace separate from the screen you share where your operating system and
                  conferencing app support it. Visibility depends on the capture method, so test it before a
                  real interview.
                </p>
              </div>
            </div>
            <Button variant="outline" className="shrink-0 bg-surface" onClick={() => void openOverlay()}>
              <Layers size={14} /> Open overlay
            </Button>
          </section>
        </>
      )}
    </PageContainer>
  );
}

function CaptureTile({
  active,
  icon: Icon,
  title,
  badge,
  detail,
}: {
  active: boolean;
  icon: typeof Mic;
  title: string;
  badge: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface-soft p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Icon size={14} className={active ? "text-success" : "text-ink-faint"} />
          {title}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            active ? "bg-success-surface text-success" : "bg-muted text-ink-soft"
          }`}
        >
          {badge}
        </span>
      </div>
      <p className="mt-1.5 text-xs leading-5 text-ink-soft">{detail}</p>
    </div>
  );
}
