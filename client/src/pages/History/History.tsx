import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Clock, History as HistoryIcon, RefreshCw } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

export function History() {
  const [sessions, setSessions] = useState<readonly any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const api = (window as any).veyra?.practice;

  const load = async () => {
    setLoading(true);
    setError(undefined);
    try {
      if (!api?.listSessions) throw new Error("Practice/session listing API unavailable.");
      const res = await api.listSessions({});
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to list sessions.");
      setSessions(res.data ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load history.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <PageContainer>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6B4FE0]">
            Activity archive
          </p>
          <h1 className="mt-1.5 text-[28px] font-bold tracking-tight text-[#182044] sm:text-[32px]">
            Interview History
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-[#4E5A7E]">
            Persisted practice and live sessions for the active profile. Open a session to review progress and reports where available.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} loading={loading}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      <Card className="mt-6 border-[#E2E5EF] bg-white shadow-[0_12px_36px_-28px_rgba(24,32,68,0.28)]">
        <CardContent className="p-5 sm:p-6">
          {loading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="h-16 animate-pulse rounded-xl bg-[#F4F5FA]" />
              ))}
            </div>
          ) : sessions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D5D8E6] bg-[#F8F9FD] p-8 text-center">
              <div className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-[#ECE9FB] text-[#6B4FE0]">
                <HistoryIcon size={18} />
              </div>
              <p className="mt-3 text-sm font-semibold text-[#182044]">No sessions recorded yet</p>
              <p className="mt-1 text-xs text-[#4E5A7E]">
                Start your first practice or live session from{" "}
                <Link className="font-semibold text-[#6B4FE0] hover:underline" to="/interview/setup">
                  Interview Setup
                </Link>
                .
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E5EF]">
              {sessions.map((s: any) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5">
                      <p className="truncate text-sm font-semibold text-[#182044]">
                        {s.title ?? s.targetRole ?? s.id}
                      </p>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                          s.status === "completed"
                            ? "bg-emerald-50 text-emerald-700"
                            : s.status === "active"
                            ? "bg-[#ECE9FB] text-[#5638C4]"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {s.status ?? "saved"}
                      </span>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#4E5A7E]">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} className="text-[#8891A9]" />
                        {s.questionsAnswered ?? 0}/{s.questionCount ?? "?"} answered
                      </span>
                      <span>·</span>
                      <span>Role: {s.targetRole ?? "—"}</span>
                      <span>·</span>
                      <span>Domain: {s.domain ?? "—"}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link to={`/practice?sessionId=${encodeURIComponent(s.id)}`}>
                      <Button size="sm" variant="outline">
                        Open practice
                      </Button>
                    </Link>
                    <Link to={`/history/${encodeURIComponent(s.id)}`}>
                      <Button size="sm">
                        Details <ArrowRight size={13} />
                      </Button>
                    </Link>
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
