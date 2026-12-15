import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Cpu,
  History,
  KeyRound,
  Mic,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Link } from "react-router-dom";

import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";

import brandMark from "@/assets/veyra-mark.svg";

type ProviderStatus = {
  executionMode: string;
  providers: readonly { providerId: string; configured: boolean }[];
};

type DashboardSession = {
  id: string;
  title?: string | null;
  targetRole?: string;
  status?: string;
  questionsAnswered?: number;
  questionCount?: number;
  domain?: string;
};

type HardwareStatus = {
  localRuntimeReady: boolean;
  runtimeNames: readonly string[];
};

interface Loaded<T> {
  readonly state: "loading" | "ready" | "unavailable" | "error";
  readonly data?: T;
  readonly error?: string;
}

function unavailable<T>(message: string): Loaded<T> {
  return { state: "unavailable", error: message };
}

function sessionStatus(status?: string): { label: string; variant: "success" | "warning" | "info" | "default" } {
  switch (status) {
    case "completed":
      return { label: "Completed", variant: "success" };
    case "active":
      return { label: "In progress", variant: "info" };
    case "paused":
      return { label: "Paused", variant: "warning" };
    default:
      return { label: status ? status.replace(/_/g, " ") : "Saved", variant: "default" };
  }
}

export function Dashboard() {
  const [sessions, setSessions] = useState<Loaded<readonly DashboardSession[]>>({ state: "loading" });
  const [providers, setProviders] = useState<Loaded<ProviderStatus>>({ state: "loading" });
  const [hardware, setHardware] = useState<Loaded<HardwareStatus>>({ state: "loading" });
  const [account, setAccount] = useState<Loaded<{ authenticated: boolean; email?: string }>>({ state: "loading" });

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      if (!window.veyra?.practice?.listSessions) {
        if (!cancelled) setSessions(unavailable("Practice history is available in the desktop app."));
        return;
      }
      try {
        const result = await window.veyra.practice.listSessions({});
        if (!result.success) {
          throw new Error(result.error?.message ?? "Session history could not be loaded.");
        }
        if (!cancelled) setSessions({ state: "ready", data: (result.data ?? []).slice(0, 5) });
      } catch (error) {
        if (!cancelled) {
          setSessions({
            state: "error",
            error: error instanceof Error ? error.message : "Session history could not be loaded.",
          });
        }
      }
    })();

    void (async () => {
      if (!window.veyra?.providers?.getStatus) {
        if (!cancelled) setProviders(unavailable("Provider status is available in the desktop app."));
        return;
      }
      try {
        const result = await window.veyra.providers.getStatus();
        if (!result.success || !result.data) {
          throw new Error(result.error?.message ?? "Provider status is unavailable.");
        }
        if (!cancelled) setProviders({ state: "ready", data: result.data });
      } catch (error) {
        if (!cancelled) {
          setProviders({
            state: "error",
            error: error instanceof Error ? error.message : "Provider status is unavailable.",
          });
        }
      }
    })();

    void (async () => {
      if (!window.veyra?.hardware?.getAssessment) {
        if (!cancelled) setHardware(unavailable("Local hardware assessment requires the desktop app."));
        return;
      }
      try {
        const result = await window.veyra.hardware.getAssessment();
        if (!cancelled) {
          setHardware({
            state: "ready",
            data: { localRuntimeReady: result.localRuntimeReady, runtimeNames: result.runtimeNames },
          });
        }
      } catch (error) {
        if (!cancelled) {
          setHardware({
            state: "error",
            error: error instanceof Error ? error.message : "Hardware assessment is unavailable.",
          });
        }
      }
    })();

    void (async () => {
      if (!window.veyra?.platform?.getState) {
        if (!cancelled) setAccount(unavailable("Account status requires the desktop app."));
        return;
      }
      try {
        const result = await window.veyra.platform.getState();
        if (!cancelled) {
          setAccount({
            state: "ready",
            data: { authenticated: result.authenticated, email: result.user?.email ?? undefined },
          });
        }
      } catch (error) {
        if (!cancelled) {
          setAccount({
            state: "error",
            error: error instanceof Error ? error.message : "Account status is unavailable.",
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const sessionList = sessions.data ?? [];
  const latest = sessionList.find((session) => session.status === "paused") ?? sessionList[0];
  const configuredProviders = providers.data?.providers.filter((provider) => provider.configured).length ?? 0;
  const providerCount = providers.data?.providers.length ?? 0;
  const signedIn = account.data?.authenticated ?? false;
  const localReady = hardware.data?.localRuntimeReady ?? false;

  return (
    <PageContainer className="space-y-6 py-6 sm:py-7">
      <PageHeader
        eyebrow="Workspace"
        title="Dashboard"
        description="Your preparation, live context and recent sessions in one place."
        actions={
          <>
            <Link to="/live">
              <Button variant="outline">
                <Mic size={15} /> Live copilot
              </Button>
            </Link>
            <Link to="/interview/setup">
              <Button>
                <Sparkles size={15} /> Start practice
              </Button>
            </Link>
          </>
        }
      />

      <section className="relative overflow-hidden rounded-[20px] bg-[#26243a] px-6 py-7 text-white sm:px-8 sm:py-8">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -right-24 -top-32 h-80 w-80 rounded-full border border-white/[0.08]" />
          <div className="absolute -right-6 -top-16 h-56 w-56 rounded-full border border-white/[0.08]" />
          <div className="absolute bottom-[-120px] left-1/3 h-64 w-64 rounded-full bg-brand/25 blur-3xl" />
        </div>
        <img
          src={brandMark}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute right-6 top-6 hidden h-20 w-20 opacity-90 sm:block lg:right-10 lg:h-24 lg:w-24"
        />
        <div className="relative max-w-2xl">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#c6bff0]">
            {signedIn ? "Account connected" : "Local-first workspace"}
          </p>
          <h2 className="mt-3 text-[26px] font-semibold leading-tight tracking-[-0.04em] sm:text-[32px]">
            Prepare with a clearer head.
          </h2>
          <p className="mt-2 max-w-lg text-sm leading-6 text-white/65">
            Build the context your copilot can rely on, rehearse out loud, and keep every suggestion tied to
            evidence you can verify.
          </p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <Link to="/interview/setup">
              <Button className="bg-white text-[#26243a] hover:bg-[#efeafb]">
                Start a practice <ArrowRight size={15} />
              </Button>
            </Link>
            {latest ? (
              <Link
                to={`/history/${encodeURIComponent(latest.id)}`}
                className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/20 px-4 text-sm font-medium text-white transition-colors hover:bg-white/10"
              >
                <History size={14} /> Continue latest
              </Link>
            ) : (
              <Link
                to="/preparation"
                className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/20 px-4 text-sm font-medium text-white transition-colors hover:bg-white/10"
              >
                <Sparkles size={14} /> Build your context
              </Link>
            )}
          </div>
        </div>
      </section>

      <section aria-label="Workspace status" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatusTile
          icon={Sparkles}
          label="Execution mode"
          value={providers.state === "ready" ? formatExecutionMode(providers.data?.executionMode) : statusValue(providers)}
          detail={providers.state === "error" ? providers.error : "Your current AI preference"}
        />
        <StatusTile
          icon={KeyRound}
          label="AI providers"
          value={
            providers.state === "ready"
              ? `${configuredProviders} of ${providerCount} configured`
              : statusValue(providers)
          }
          detail={providers.state === "error" ? providers.error : "Keys stay in OS-backed storage"}
        />
        <StatusTile
          icon={Cpu}
          label="Local runtime"
          value={
            hardware.state === "ready"
              ? localReady
                ? "Ready"
                : "Not ready"
              : statusValue(hardware)
          }
          detail={
            hardware.state === "ready"
              ? hardware.data?.runtimeNames.length
                ? hardware.data.runtimeNames.join(", ")
                : "No runtime reported."
              : hardware.state === "error"
                ? hardware.error
                : "Checking this device…"
          }
        />
        <StatusTile
          icon={ShieldCheck}
          label="Capture"
          value="User controlled"
          detail="Microphone and screen stay off until you start them."
        />
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[1.35fr_1fr]">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History size={17} className="text-brand-strong" />
              <h2 className="text-base font-semibold text-ink">Recent sessions</h2>
            </div>
            <Link to="/history" className="text-xs font-medium text-brand-strong hover:underline">
              View all history
            </Link>
          </CardHeader>
          <CardContent className="pt-1">
            {sessions.state === "loading" ? (
              <p role="status" className="py-8 text-center text-sm text-ink-faint">
                Loading your sessions…
              </p>
            ) : sessions.state !== "ready" ? (
              <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center">
                <p className="text-sm font-medium text-ink">Session history is unavailable</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-ink-faint">
                  {sessions.error ?? "Open VEYRA Desktop to load your practice history."}
                </p>
              </div>
            ) : sessionList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center">
                <p className="text-sm font-medium text-ink">No practice sessions yet</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-ink-faint">
                  Set up your first practice session to start building a history of answers and feedback.
                </p>
                <Link to="/interview/setup" className="mt-4 inline-block">
                  <Button size="sm" variant="secondary">
                    Set up practice <ArrowRight size={14} />
                  </Button>
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {sessionList.map((session) => {
                  const status = sessionStatus(session.status);
                  const total = session.questionCount ?? 0;
                  const answered = session.questionsAnswered ?? 0;
                  const percent = total > 0 ? Math.min(100, Math.round((answered / total) * 100)) : 0;
                  return (
                    <li key={session.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-1 last:pb-1">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-brand-soft text-brand-strong">
                        <Mic size={16} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium text-ink">
                            {session.title || session.targetRole || "Practice session"}
                          </p>
                          <Badge variant={status.variant}>{status.label}</Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-faint">
                          {session.domain ?? "Practice"}
                          {total > 0 ? ` · ${answered} of ${total} questions` : ""}
                        </p>
                        {total > 0 && (
                          <div className="mt-2 h-1 w-full max-w-[220px] overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-brand/70"
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        )}
                      </div>
                      <Link
                        to={`/history/${encodeURIComponent(session.id)}`}
                        className="text-xs font-medium text-brand-strong hover:underline"
                      >
                        Review
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <CheckCircle2 size={17} className="text-brand-strong" />
                <h2 className="text-base font-semibold text-ink">Workspace readiness</h2>
              </div>
              <p className="text-xs leading-5 text-ink-faint">
                Signals from this device. Nothing here starts capture or sends your data elsewhere.
              </p>
            </CardHeader>
            <CardContent className="space-y-3 pt-1">
              <ReadinessRow
                icon={UserRound}
                label="Account"
                detail={signedIn ? account.data?.email ?? "Signed in" : "Running locally without an account"}
                ready={signedIn}
                to="/account"
                action={signedIn ? "Manage" : "Sign in"}
              />
              <ReadinessRow
                icon={KeyRound}
                label="AI provider"
                detail={
                  providers.state === "ready"
                    ? configuredProviders > 0
                      ? `${configuredProviders} provider${configuredProviders === 1 ? "" : "s"} configured`
                      : "No provider key stored yet"
                    : statusValue(providers)
                }
                ready={configuredProviders > 0}
                to="/settings?section=ai"
                action="Configure"
              />
              <ReadinessRow
                icon={Cpu}
                label="Local runtime"
                detail={
                  hardware.state === "ready"
                    ? localReady
                      ? hardware.data?.runtimeNames.join(", ") || "Available"
                      : "Not available on this device"
                    : statusValue(hardware)
                }
                ready={localReady}
                to="/ai-setup"
                action="Review"
              />
              <ReadinessRow
                icon={ShieldCheck}
                label="Capture permissions"
                detail="Checked only when you start a feature"
                ready
                to="/settings?section=privacy"
                action="Review"
              />
            </CardContent>
          </Card>

          <Card className="border-brand-line bg-surface-tint">
            <CardContent className="flex gap-3 p-4">
              <ShieldCheck size={17} className="mt-0.5 shrink-0 text-brand-strong" />
              <div>
                <p className="text-sm font-semibold text-ink">Private by default</p>
                <p className="mt-1 text-xs leading-5 text-ink-soft">
                  Guidance is grounded in the context you add. Evidence stays labelled with its source, and
                  assumptions are called out instead of being presented as fact.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}

function statusValue(loaded: { state: string; error?: string }): string {
  if (loaded.state === "loading") return "Loading…";
  if (loaded.state === "error") return "Unavailable";
  if (loaded.state === "unavailable") return "Desktop only";
  return "—";
}

function formatExecutionMode(mode?: string): string {
  if (!mode) return "Not set";
  const words = mode.replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function StatusTile({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: typeof Sparkles;
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <Card>
      <CardContent className="flex min-h-[108px] gap-3 p-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-brand-soft text-brand-strong">
          <Icon size={17} />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-faint">{label}</p>
          <p className="mt-1 truncate text-[15px] font-semibold text-ink">{value}</p>
          <p className="mt-1 line-clamp-2 text-xs leading-4 text-ink-faint">{detail}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function ReadinessRow({
  icon: Icon,
  label,
  detail,
  ready,
  to,
  action,
}: {
  icon: typeof UserRound;
  label: string;
  detail: string;
  ready: boolean;
  to: string;
  action: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-soft px-3 py-2.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface text-ink-soft">
        <Icon size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="text-xs font-semibold text-ink">{label}</p>
          {ready ? (
            <CheckCircle2 size={12} className="text-success" aria-label="Ready" />
          ) : (
            <CircleAlert size={12} className="text-warning" aria-label="Needs attention" />
          )}
        </div>
        <p className="truncate text-[11px] text-ink-faint">{detail}</p>
      </div>
      <Link to={to} className="shrink-0 text-[11px] font-medium text-brand-strong hover:underline">
        {action}
      </Link>
    </div>
  );
}
