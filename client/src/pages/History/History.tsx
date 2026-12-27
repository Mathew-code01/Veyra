import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Clock, History as HistoryIcon, RefreshCw, Trash2 } from "lucide-react";

import { PageContainer } from "@/components/layout/PageContainer";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { friendlyErrorMessage } from "@/lib/errors";

export function History() {
  const [sessions, setSessions] = useState<readonly any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [deletingId, setDeletingId] = useState<string>();
  const [actionError, setActionError] = useState<string>();

  const removeSession = async (session: any) => {
    const sessionId = String(session?.id ?? "");
    if (!sessionId || deletingId) return;
    const label = session.title ?? session.targetRole ?? "this session";
    if (!window.confirm(`Delete "${label}" permanently? Its questions, answers, and notes will be removed.`)) {
      return;
    }
    setDeletingId(sessionId);
    setActionError(undefined);
    try {
      const runtime = window.veyra?.runtime;
      const practice = window.veyra?.practice;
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
      setSessions((current) => current.filter((item) => String(item?.id) !== sessionId));
    } catch (cause) {
      setActionError(
        friendlyErrorMessage(cause, "VEYRA could not delete this session. Nothing was changed. Try again."),
      );
    } finally {
      setDeletingId(undefined);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const api = window.veyra?.practice;
      if (!api?.listSessions) {
        throw new Error("Practice services are unavailable. Open this workspace in VEYRA Desktop.");
      }
      const res = await api.listSessions({});
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to list sessions.");
      setSessions(res.data ?? []);
    } catch (cause) {
      setError(
        friendlyErrorMessage(
          cause,
          "VEYRA could not load your session history. Saved sessions were not changed. Try again or open support if this continues.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageContainer className="space-y-5 py-6 sm:py-7">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="veyra-eyebrow">Activity archive</p>
          <h1 className="veyra-title mt-1 text-[27px]">Interview history</h1>
          <p className="veyra-subtitle mt-2 max-w-2xl">
            Persisted practice and live sessions for the active profile. Open a session to review
            progress and reports where available.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} loading={loading}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </header>

      {error && (
        <ErrorState
          title="Session history did not load"
          message={error}
          onRetry={() => void load()}
          retryLabel="Reload history"
        />
      )}
      {actionError && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-surface px-4 py-3 text-sm text-danger">
          {actionError}
        </p>
      )}

      <Card>
        <CardContent className="p-5 sm:p-6">
          {loading ? (
            <LoadingState label="Loading your sessions…" rows={3} />
          ) : sessions.length === 0 ? (
            <EmptyState
              icon={HistoryIcon}
              title="No sessions recorded yet"
              description="Start a practice or live session and its record will appear here for review."
              action={
                <Link to="/interview/setup">
                  <Button size="sm">
                    Open interview setup <ArrowRight size={14} />
                  </Button>
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {sessions.map((session: any) => (
                <li
                  key={session.id}
                  className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5">
                      <p className="truncate text-sm font-semibold text-ink">
                        {session.title ?? session.targetRole ?? session.id}
                      </p>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          session.status === "completed"
                            ? "border-success/20 bg-success-surface text-success"
                            : session.status === "active"
                              ? "border-brand-line bg-brand-soft text-brand-strong"
                              : "border-line bg-surface-soft text-ink-soft"
                        }`}
                      >
                        {session.status ?? "saved"}
                      </span>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} className="text-ink-faint" />
                        {session.questionsAnswered ?? 0}/{session.questionCount ?? "?"} answered
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Role: {session.targetRole ?? "—"}</span>
                      <span aria-hidden="true">·</span>
                      <span>Domain: {session.domain ?? "—"}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {session.status !== "completed" && (
                      <Link to={`/live?sessionId=${encodeURIComponent(session.id)}`}>
                        <Button size="sm" variant="outline">
                          Resume
                        </Button>
                      </Link>
                    )}
                    <Link to={`/practice?sessionId=${encodeURIComponent(session.id)}`}>
                      <Button size="sm" variant="outline">
                        Open practice
                      </Button>
                    </Link>
                    <Link to={`/history/${encodeURIComponent(session.id)}`}>
                      <Button size="sm">
                        Details <ArrowRight size={13} />
                      </Button>
                    </Link>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Delete session ${session.title ?? session.id}`}
                      title="Delete session permanently"
                      disabled={Boolean(deletingId)}
                      onClick={() => void removeSession(session)}
                    >
                      <Trash2 size={13} />
                      {deletingId === session.id ? "Deleting..." : "Delete"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
