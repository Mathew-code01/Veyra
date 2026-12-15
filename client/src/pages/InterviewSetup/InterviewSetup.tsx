import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, CircleAlert, CircleCheck, Play, Sparkles } from "lucide-react";

import { PageContainer } from "@/components/layout/PageContainer";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/common/ErrorState";
import { friendlyErrorMessage } from "@/lib/errors";

export function InterviewSetup() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<"practice" | "live">(
    params.get("mode") === "live" ? "live" : "practice",
  );
  const [targetRole, setTargetRole] = useState("");
  const [domain, setDomain] = useState("general_employment");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const runtime = window.veyra?.runtime;
  const audio = window.veyra?.audio;
  const capture = (window as { veyra?: { capture?: unknown } }).veyra?.capture;

  const checks = useMemo(
    () => [
      {
        name: "Unified runtime",
        ok: Boolean(runtime),
        detail: runtime
          ? "Available via the desktop bridge."
          : "Unavailable in this environment.",
      },
      {
        name: "Audio capture",
        ok: Boolean(audio),
        detail: audio
          ? "Device, permission and session APIs are exposed. A real microphone starts only when you explicitly start capture."
          : "Unavailable in this environment.",
      },
      {
        name: "Screen capture",
        ok: Boolean(capture),
        detail: capture
          ? "Source listing and session APIs are exposed. Screen capture stays off until you choose to start it."
          : "Unavailable in this environment.",
      },
    ],
    [runtime, audio, capture],
  );

  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!runtime) {
        throw new Error("Runtime API unavailable. Open this workspace in VEYRA Desktop.");
      }
      const created = await runtime.createSession({
        mode,
        targetRole: targetRole.trim() || undefined,
        domain,
        interviewType: "mixed",
        questionCount: 5,
      });
      if (!created?.success || !created?.data?.sessionId) {
        throw new Error(created?.error?.message ?? "Failed to create session.");
      }
      const started = await runtime.startSession({ sessionId: created.data.sessionId });
      if (started && started.success === false) {
        throw new Error(started.error?.message ?? "The session could not be started.");
      }
      navigate(
        mode === "live"
          ? `/live?sessionId=${encodeURIComponent(created.data.sessionId)}`
          : `/practice?sessionId=${encodeURIComponent(created.data.sessionId)}`,
      );
    } catch (cause) {
      setError(
        friendlyErrorMessage(
          cause,
          "VEYRA could not start the session. Check your workspace setup and try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageContainer className="space-y-5 py-6 sm:py-7">
      <header className="border-b border-line pb-5">
        <p className="veyra-eyebrow">Get ready</p>
        <h1 className="veyra-title mt-1 text-[27px]">Set up your session</h1>
        <p className="veyra-subtitle mt-2 max-w-2xl">
          Choose a practice or live workspace and add role context. Capture and transcription stay
          off until you explicitly enable them.
        </p>
      </header>

      {error && (
        <ErrorState
          title="Session did not start"
          message={error}
          onRetry={() => void start()}
          retryLabel="Try again"
        />
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[1.1fr_.9fr]">
        <Card>
          <CardHeader className="border-b border-line bg-surface-soft/60 px-5 py-4">
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-brand-strong" />
              <h2 className="text-sm font-semibold text-ink">Session configuration</h2>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 p-5">
            <label className="veyra-label">
              Workspace type
              <select
                className="veyra-input mt-1.5 px-3"
                value={mode}
                onChange={(event) => setMode(event.target.value as "practice" | "live")}
              >
                <option value="practice">Practice — typed answers with structured feedback</option>
                <option value="live">Live workspace — contextual assistance during an interview</option>
              </select>
            </label>
            <label className="veyra-label">
              Target role <span className="font-normal text-ink-faint">(optional)</span>
              <input
                className="veyra-input mt-1.5 px-3"
                value={targetRole}
                maxLength={160}
                onChange={(event) => setTargetRole(event.target.value)}
                placeholder="e.g. Product designer"
              />
            </label>
            <label className="veyra-label">
              Interview domain
              <input
                className="veyra-input mt-1.5 px-3"
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                placeholder="e.g. software_engineering, healthcare, finance"
              />
            </label>
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <Button onClick={() => void start()} loading={busy}>
                {!busy && <Play size={14} />} Create &amp; start
              </Button>
              <Link to="/preparation">
                <Button variant="outline">
                  Detailed preparation <ArrowRight size={14} />
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-line bg-surface-soft/60 px-5 py-4">
            <h2 className="text-sm font-semibold text-ink">Device &amp; permission readiness</h2>
          </CardHeader>
          <CardContent className="space-y-3 p-5">
            {checks.map((check) => (
              <div key={check.name} className="rounded-xl border border-line bg-surface-soft p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-ink">{check.name}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      check.ok
                        ? "border-success/20 bg-success-surface text-success"
                        : "border-warning/25 bg-warning-surface text-warning"
                    }`}
                  >
                    {check.ok ? <CircleCheck size={11} /> : <CircleAlert size={11} />}
                    {check.ok ? "Available" : "Unavailable"}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-ink-soft">{check.detail}</p>
              </div>
            ))}
            <p className="text-xs leading-5 text-ink-soft">
              No microphone or screen capture starts automatically. Permission state can be
              reviewed any time in Settings → Privacy &amp; permissions.
            </p>
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
