import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Play, Settings2 } from "lucide-react";

import { PageContainer } from "@/components/layout/PageContainer";
import { ErrorState } from "@/components/common/ErrorState";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { friendlyErrorMessage } from "@/lib/errors";

const DOMAINS = [
  "software_engineering",
  "data_science",
  "cybersecurity",
  "business_management",
  "finance",
  "healthcare",
  "education",
  "human_resources",
  "customer_support",
  "sales",
  "marketing",
  "legal",
  "operations",
  "leadership",
  "general_employment",
];

export function Preparation() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"practice" | "live">("practice");
  const [targetRole, setTargetRole] = useState("");
  const [domain, setDomain] = useState("general_employment");
  const [questionCount, setQuestionCount] = useState(5);
  const [jobDescription, setJobDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const rt = window.veyra?.runtime;
      if (!rt) throw new Error("Unified runtime API is not available in this build.");
      const created = await rt.createSession({
        mode,
        targetRole: targetRole.trim() || undefined,
        domain,
        questionCount,
        jobDescription: jobDescription.trim() || undefined,
        interviewType: "mixed",
      });
      if (!created?.success || !created?.data?.sessionId) {
        throw new Error(created?.error?.message ?? "Failed to create session.");
      }
      const started = await rt.startSession({ sessionId: created.data.sessionId });
      if (!started?.success) {
        throw new Error(started?.error?.message ?? "Failed to start session.");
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
        <p className="veyra-eyebrow">Preparation</p>
        <h1 className="veyra-title mt-1 text-[27px]">Interview preparation &amp; setup</h1>
        <p className="veyra-subtitle mt-2 max-w-2xl">
          Configure and start a practice or live session using the unified interview runtime.
          Capture, transcription and external requests stay off until you explicitly enable them.
        </p>
      </header>

      {error && (
        <ErrorState
          title="Preparation did not start a session"
          message={error}
          onRetry={() => void start()}
          retryLabel="Try again"
        />
      )}

      <Card>
        <CardHeader className="border-b border-line bg-surface-soft/60 px-5 py-4">
          <div className="flex items-center gap-2">
            <Settings2 size={16} className="text-brand-strong" />
            <h2 className="text-sm font-semibold text-ink">Session setup</h2>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="veyra-label">
            Workspace type
            <select
              className="veyra-input mt-1.5 px-3"
              value={mode}
              onChange={(event) => setMode(event.target.value as "practice" | "live")}
            >
              <option value="practice">Practice</option>
              <option value="live">Live (assistance workspace)</option>
            </select>
          </label>
          <label className="veyra-label">
            Target role <span className="font-normal text-ink-faint">(optional)</span>
            <input
              className="veyra-input mt-1.5 px-3"
              value={targetRole}
              maxLength={160}
              onChange={(event) => setTargetRole(event.target.value)}
              placeholder="e.g. Nurse, Software Engineer, Product Manager"
            />
          </label>
          <label className="veyra-label">
            Professional domain
            <select
              className="veyra-input mt-1.5 px-3"
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
            >
              {DOMAINS.map((item) => (
                <option key={item} value={item}>
                  {item.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="veyra-label">
            Question count (practice)
            <input
              type="number"
              min={1}
              max={20}
              className="veyra-input mt-1.5 px-3"
              value={questionCount}
              onChange={(event) =>
                setQuestionCount(Math.min(20, Math.max(1, Number(event.target.value || 5))))
              }
            />
          </label>
          <label className="veyra-label sm:col-span-2">
            Job description / context{" "}
            <span className="font-normal text-ink-faint">(optional)</span>
            <textarea
              className="veyra-input mt-1.5 min-h-28 px-3 py-2.5"
              value={jobDescription}
              onChange={(event) => setJobDescription(event.target.value)}
              placeholder="Paste the target job description or interview context. It stays local unless you explicitly authorize an external request elsewhere."
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4 sm:col-span-2">
            <Button onClick={() => void start()} loading={busy}>
              {!busy && <Play size={14} />} Start session
            </Button>
            <p className="max-w-xl text-xs leading-5 text-ink-faint">
              Live audio and screen capture remain user-initiated and may be unavailable in this
              environment; nothing here fakes capture or transcription.
            </p>
          </div>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
