import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, FileText, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { friendlyErrorMessage } from "@/lib/errors";

export function SessionDetails() {
  const { sessionId = "" } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<any>();
  const [report, setReport] = useState<any>();
  const [error, setError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [loading, setLoading] = useState(true);
  const practice = (window as any).veyra?.practice;
  const runtime = (window as any).veyra?.runtime;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(undefined);
      try {
        if (practice?.getSession) {
          const res = await practice.getSession({ sessionId });
          if (res?.success && !cancelled) setState(res.data);
          const rep = await practice.getReport?.({ sessionId });
          if (rep?.success && !cancelled) setReport(rep.data);
        } else if (runtime?.getState) {
          const res = await runtime.getState({ sessionId });
          if (res?.success && !cancelled) setState(res.data);
        } else {
          throw new Error("Session APIs unavailable.");
        }
        // Merge runtime-only fields (notes and last guidance) for live sessions
        // even when the practice view already supplied the base record.
        if (runtime?.getState && !cancelled) {
          try {
            const runtimeRes = await runtime.getState({ sessionId });
            if (runtimeRes?.success && runtimeRes.data && !cancelled) {
              setState((current: any) => ({
                ...(current ?? {}),
                status: runtimeRes.data.status ?? current?.status,
                mode: current?.mode ?? runtimeRes.data.mode,
                notes: runtimeRes.data.notes,
                lastGuidance: runtimeRes.data.lastGuidance,
              }));
            }
          } catch {
            // Runtime fields are additive; the session record still renders.
          }
        }
      } catch (e) {
        if (!cancelled) setError(friendlyErrorMessage(e, "VEYRA could not load this session. Try again."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, practice, runtime]);

  const deleteSession = async () => {
    if (deleting) return;
    const label = state?.title ?? state?.targetRole ?? "this session";
    if (!window.confirm(`Delete "${label}" permanently? Its questions, answers, and notes will be removed.`)) {
      return;
    }
    setDeleting(true);
    setActionError(undefined);
    try {
      const result = runtime?.deleteSession
        ? await runtime.deleteSession({ sessionId })
        : practice?.deleteSession
          ? await practice.deleteSession({ sessionId })
          : undefined;
      if (!result) {
        throw new Error("Session deletion is unavailable. Open this workspace in VEYRA Desktop.");
      }
      if (!result.success) {
        throw new Error(result.error?.message ?? "Failed to delete session.");
      }
      navigate("/history", { replace: true });
    } catch (cause) {
      setActionError(
        friendlyErrorMessage(cause, "VEYRA could not delete this session. Nothing was changed. Try again."),
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <PageContainer>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6B4FE0]">
            Session record
          </p>
          <h1 className="mt-1.5 text-[28px] font-bold tracking-tight text-[#182044] sm:text-[32px]">
            Session Details
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-[#4E5A7E]">
            Persisted session state and available report data.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/history">
            <Button variant="outline">
              <ArrowLeft size={14} /> Back
            </Button>
          </Link>
          {state && state.status !== "completed" && (
            <Link to={`/live?sessionId=${encodeURIComponent(sessionId)}`}>
              <Button variant="outline">
                <RotateCcw size={14} /> Resume live session
              </Button>
            </Link>
          )}
          <Link to={`/practice?sessionId=${encodeURIComponent(sessionId)}`}>
            <Button>
              <Sparkles size={14} /> Open in practice
            </Button>
          </Link>
          <Button
            variant="outline"
            onClick={() => void deleteSession()}
            disabled={deleting}
            className="border-rose-200 text-rose-700 hover:border-rose-300 hover:bg-rose-50"
          >
            <Trash2 size={14} /> {deleting ? "Deleting..." : "Delete session"}
          </Button>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {actionError}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <div className="h-56 animate-pulse rounded-2xl bg-white border border-[#E2E5EF]" />
          <div className="h-56 animate-pulse rounded-2xl bg-white border border-[#E2E5EF]" />
        </div>
      ) : (
        <div className="mt-6 grid gap-5 lg:grid-cols-2">
          <Card className="border-[#E2E5EF] bg-white shadow-[0_12px_36px_-28px_rgba(24,32,68,0.28)]">
            <CardHeader className="border-b border-[#E2E5EF] bg-[#F8F9FD] px-5 py-4">
              <div className="flex items-center gap-2">
                <FileText size={16} className="text-[#6B4FE0]" />
                <h2 className="text-sm font-bold text-[#182044]">Session state</h2>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 p-5 text-sm">
              {!state ? (
                <p className="text-xs text-[#4E5A7E]">No session state available.</p>
              ) : (
                <dl className="divide-y divide-[#E2E5EF] text-xs">
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="font-medium text-[#4E5A7E]">Session ID</dt>
                    <dd className="break-all font-mono text-[#182044]">
                      {state.id ?? state.sessionId}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="font-medium text-[#4E5A7E]">Status</dt>
                    <dd className="font-semibold capitalize text-[#182044]">{state.status}</dd>
                  </div>
                  {state.mode && (
                    <div className="flex justify-between gap-4 py-2.5">
                      <dt className="font-medium text-[#4E5A7E]">Mode</dt>
                      <dd className="capitalize text-[#182044]">{state.mode}</dd>
                    </div>
                  )}
                  {state.targetRole && (
                    <div className="flex justify-between gap-4 py-2.5">
                      <dt className="font-medium text-[#4E5A7E]">Target role</dt>
                      <dd className="text-[#182044]">{state.targetRole}</dd>
                    </div>
                  )}
                  {state.domain && (
                    <div className="flex justify-between gap-4 py-2.5">
                      <dt className="font-medium text-[#4E5A7E]">Domain</dt>
                      <dd className="text-[#182044]">{state.domain}</dd>
                    </div>
                  )}
                  {state.questionCount != null && (
                    <div className="flex justify-between gap-4 py-2.5">
                      <dt className="font-medium text-[#4E5A7E]">Progress</dt>
                      <dd className="font-semibold text-[#182044]">
                        {state.questionsAnswered ?? 0}/{state.questionCount}
                      </dd>
                    </div>
                  )}
                  {state.currentQuestion?.text && (
                    <div className="pt-3">
                      <dt className="font-medium text-[#4E5A7E]">Current / last question</dt>
                      <dd className="mt-1.5 rounded-xl border border-[#E2E5EF] bg-[#F8F9FD] p-3 text-[#182044]">
                        {state.currentQuestion.text}
                      </dd>
                    </div>
                  )}
                  {state.notes && (
                    <div className="pt-3">
                      <dt className="font-medium text-[#4E5A7E]">Interview notes</dt>
                      <dd className="mt-1.5 whitespace-pre-wrap rounded-xl border border-[#E2E5EF] bg-[#F8F9FD] p-3 text-[#182044]">
                        {state.notes}
                      </dd>
                    </div>
                  )}
                  {state.lastGuidance?.questionText && (
                    <div className="pt-3">
                      <dt className="font-medium text-[#4E5A7E]">Last analysed question</dt>
                      <dd className="mt-1.5 rounded-xl border border-[#E2E5EF] bg-[#F8F9FD] p-3 text-[#182044]">
                        {state.lastGuidance.questionText}
                        {state.lastGuidance.guidance?.headline && (
                          <p className="mt-1 text-xs text-[#4E5A7E]">
                            {state.lastGuidance.guidance.headline}
                          </p>
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
            </CardContent>
          </Card>

          <Card className="border-[#E2E5EF] bg-white shadow-[0_12px_36px_-28px_rgba(24,32,68,0.28)]">
            <CardHeader className="border-b border-[#E2E5EF] bg-[#F8F9FD] px-5 py-4">
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-[#6B4FE0]" />
                <h2 className="text-sm font-bold text-[#182044]">Report &amp; insights</h2>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 p-5 text-sm">
              {!report ? (
                <div className="rounded-xl border border-dashed border-[#D5D8E6] bg-[#F8F9FD] p-6 text-center">
                  <p className="text-xs font-semibold text-[#182044]">No completed report yet</p>
                  <p className="mt-1 text-xs leading-5 text-[#4E5A7E]">
                    Complete a practice session to generate structured feedback.
                  </p>
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-[#D6CBFF] bg-[#F5F2FF] p-3.5">
                    <p className="text-xs font-semibold text-[#5638C4]">Overall assessment</p>
                    {report.overallScore != null && (
                      <p className="mt-1 text-lg font-bold text-[#182044]">
                        {report.overallScore}/100
                      </p>
                    )}
                    <p className="mt-1 text-xs leading-5 text-[#4E5A7E]">
                      {report.overallAssessment}
                    </p>
                  </div>
                  {Array.isArray(report.strengths) && report.strengths.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-[#182044]">Strengths</p>
                      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[#4E5A7E]">
                        {report.strengths.map((s: string, i: number) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {Array.isArray(report.weaknesses) && report.weaknesses.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-[#182044]">Areas to improve</p>
                      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[#4E5A7E]">
                        {report.weaknesses.map((s: string, i: number) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {Array.isArray(report.recommendedLearningAreas) &&
                    report.recommendedLearningAreas.length > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-[#182044]">
                          Recommended learning
                        </p>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[#4E5A7E]">
                          {report.recommendedLearningAreas.map((s: string, i: number) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  {report.suggestedNextSessionFocus && (
                    <div className="rounded-xl border border-[#E2E5EF] bg-[#F8F9FD] p-3 text-xs">
                      <span className="font-semibold text-[#182044]">Next focus:</span>{" "}
                      <span className="text-[#4E5A7E]">{report.suggestedNextSessionFocus}</span>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </PageContainer>
  );
}
