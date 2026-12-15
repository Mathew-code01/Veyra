import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, ClipboardCheck, RefreshCw, Target } from "lucide-react";
import { Link } from "react-router-dom";

import { PageContainer } from "@/components/layout/PageContainer";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { friendlyErrorMessage } from "@/lib/errors";

type AssessmentRow = { session: any; report?: any };

export function Assessments() {
  const [rows, setRows] = useState<AssessmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const api = window.veyra?.practice;
      if (!api?.listSessions || !api.getReport) {
        throw new Error("Assessment services are unavailable. Open this workspace in VEYRA Desktop.");
      }
      const result = await api.listSessions({});
      if (!result?.success) {
        throw new Error(result?.error?.message ?? "Could not load practice assessments.");
      }
      const sessions = (result.data ?? []).slice(0, 100);
      const completed = await Promise.all(
        sessions.map(async (session: any) => {
          if (session.status !== "completed") return { session };
          const report = await api.getReport({ sessionId: session.id });
          return { session, report: report?.success ? report.data : undefined };
        }),
      );
      setRows(completed);
    } catch (cause) {
      setError(
        friendlyErrorMessage(
          cause,
          "VEYRA could not load your practice assessments. Your saved sessions were not changed. Try again or open support if this continues.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const scored = useMemo(
    () => rows.filter((row) => Number.isFinite(row.report?.overallScore)),
    [rows],
  );
  const average = scored.length
    ? Math.round(
        scored.reduce((sum, row) => sum + row.report.overallScore, 0) / scored.length,
      )
    : undefined;

  return (
    <PageContainer className="space-y-5 py-6 sm:py-7">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="veyra-eyebrow">Practice results</p>
          <h1 className="veyra-title mt-1 text-[27px]">Assessments</h1>
          <p className="veyra-subtitle mt-2 max-w-2xl">
            Review feedback from completed practice sessions. Results are stored locally and scoped
            to the active candidate profile.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} loading={loading}>
          <RefreshCw size={15} /> Refresh
        </Button>
      </header>

      {error && (
        <ErrorState
          title="Assessments did not load"
          message={error}
          onRetry={() => void load()}
          retryLabel="Reload assessments"
        />
      )}

      {loading && rows.length === 0 ? (
        <LoadingState label="Loading saved assessments…" rows={3} />
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-2">
            <Card className="veyra-lift">
              <CardHeader className="pb-1">
                <div className="flex items-center gap-2 text-brand-strong">
                  <ClipboardCheck size={17} />
                  <h2 className="text-[12px] font-semibold text-ink-soft">Completed assessments</h2>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-semibold tracking-tight text-ink">
                  {scored.length}
                </p>
                <p className="mt-1 text-xs text-ink-faint">
                  Sessions with a saved evaluation report
                </p>
              </CardContent>
            </Card>
            <Card className="veyra-lift">
              <CardHeader className="pb-1">
                <div className="flex items-center gap-2 text-brand-strong">
                  <Target size={17} />
                  <h2 className="text-[12px] font-semibold text-ink-soft">Average score</h2>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-semibold tracking-tight text-ink">
                  {average === undefined ? "—" : `${average}/100`}
                </p>
                <p className="mt-1 text-xs text-ink-faint">
                  {scored.length ? "Calculated from your saved practice reports" : "No scored reports yet"}
                </p>
              </CardContent>
            </Card>
          </section>

          <Card>
            <CardHeader className="pb-2">
              <h2 className="text-sm font-semibold text-ink">Recent practice evaluations</h2>
              <p className="text-xs text-ink-soft">
                Open a session to review its answer feedback and report.
              </p>
            </CardHeader>
            <CardContent>
              {rows.length === 0 ? (
                <EmptyState
                  icon={ClipboardCheck}
                  title="No practice assessments yet"
                  description="Complete a practice session to see your feedback and scores here. Nothing is estimated or pre-filled."
                  action={
                    <Link to="/practice">
                      <Button size="sm">
                        Start practice <ArrowRight size={15} />
                      </Button>
                    </Link>
                  }
                />
              ) : (
                <ul className="divide-y divide-line">
                  {rows.map(({ session, report }) => (
                    <li
                      key={session.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">
                          {session.title ?? session.targetRole ?? "Practice session"}
                        </p>
                        <p className="mt-1 text-xs text-ink-faint">
                          {session.status} · {session.questionsAnswered ?? 0}/
                          {session.questionCount ?? "?"} answered · {session.domain ?? "General"}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-semibold text-ink-soft">
                          {Number.isFinite(report?.overallScore)
                            ? `${report.overallScore}/100`
                            : session.status === "completed"
                              ? "Report unavailable"
                              : "In progress"}
                        </span>
                        <Link to={`/history/${encodeURIComponent(session.id)}`}>
                          <Button size="sm" variant="outline">
                            Review
                          </Button>
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </PageContainer>
  );
}
