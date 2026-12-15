// client/src/components/onboarding/OnboardingShell.tsx

import type { ReactNode } from "react";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Info,
  ShieldCheck,
} from "lucide-react";

import brandMark from "@/assets/veyra-mark.svg";
import { Button } from "@/components/ui/Button";
import { ONBOARDING_STEPS } from "@/pages/Onboarding/onboardingFlow";
import { cn } from "@/lib/cn";

interface OnboardingShellProps {
  readonly step: number;
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly error?: string;
  readonly notice?: string;
  readonly saving?: boolean;
  readonly saved?: boolean;
  readonly busy?: boolean;
  readonly onBack?: () => void;
  readonly onContinue?: () => void;
  readonly continueLabel?: string;
  readonly continueDisabled?: boolean;
  readonly footer?: ReactNode;
}

/**
 * Integrated first-run workspace.
 *
 * This is intentionally not a centered website card: the window itself is the
 * canvas. The step rail stays fixed, the step content is the only scroll
 * region, and the action bar stays reachable at every window size.
 */
export function OnboardingShell({
  step,
  icon,
  children,
  error,
  notice,
  saved = false,
  busy = false,
  onBack,
  onContinue,
  continueLabel = "Continue",
  continueDisabled = false,
  footer,
}: OnboardingShellProps) {
  const current = ONBOARDING_STEPS[step] ?? ONBOARDING_STEPS[0];
  const total = ONBOARDING_STEPS.length;
  const progress = Math.round(((step + 1) / total) * 100);

  return (
    <main className="flex h-screen min-h-0 flex-col overflow-hidden bg-canvas text-ink">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <img src={brandMark} alt="" className="h-7 w-7 shrink-0" />
          <span className="truncate text-[12px] font-semibold tracking-[0.14em] text-ink">
            VEYRA
            <span className="ml-2 font-normal tracking-normal text-ink-faint">First-time setup</span>
          </span>
        </div>
        <div className="hidden shrink-0 items-center gap-2 text-[11px] text-ink-faint sm:flex">
          <span>
            Step {step + 1} of {total}
          </span>
          <span aria-hidden="true" className="text-line-strong">
            /
          </span>
          <span className="font-medium text-ink-soft">{current.label}</span>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[286px_minmax(0,1fr)]">
        <aside className="hidden min-h-0 flex-col overflow-hidden border-r border-line bg-surface-soft/70 px-5 py-6 lg:flex">
          <p className="veyra-eyebrow">Setup progress</p>
          <ol className="mt-4 space-y-1">
            {ONBOARDING_STEPS.map((item, index) => {
              const done = index < step;
              const active = index === step;
              return (
                <li
                  key={item.id}
                  aria-current={active ? "step" : undefined}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors",
                    active && "bg-surface shadow-[0_1px_2px_rgba(28,30,54,.04)] ring-1 ring-line",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold",
                      done
                        ? "border-transparent bg-brand text-white"
                        : active
                          ? "border-brand bg-brand-soft text-brand-strong"
                          : "border-line-strong text-ink-faint",
                    )}
                  >
                    {done ? <Check size={13} /> : index + 1}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block truncate text-[13px]",
                        active
                          ? "font-semibold text-ink"
                          : done
                            ? "text-ink-soft"
                            : "text-ink-faint",
                      )}
                    >
                      {item.label}
                    </span>
                    {active && (
                      <span className="mt-0.5 block truncate text-[11px] text-ink-faint">
                        {item.eyebrow}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>

          <div className="mt-auto rounded-xl border border-line bg-surface p-3">
            <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
              <ShieldCheck size={14} className="text-brand-strong" /> You stay in control
            </p>
            <p className="mt-1 text-[11px] leading-5 text-ink-soft">
              Capture and external requests start only when you choose. Setup makes no cloud
              request and uploads nothing.
            </p>
          </div>
        </aside>

        <section className="flex min-h-0 flex-col">
          <div className="shrink-0 border-b border-line bg-surface px-5 py-2.5 lg:hidden">
            <div className="flex items-center justify-between gap-3 text-[11px]">
              <span className="font-medium text-ink">{current.label}</span>
              <span className="text-ink-faint">
                {step + 1} / {total}
              </span>
            </div>
            <div
              className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={`Step ${step + 1} of ${total}`}
              aria-valuenow={step + 1}
              aria-valuemin={1}
              aria-valuemax={total}
            >
              <div
                className="h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>

          <div className="veyra-scroll min-h-0 flex-1 overflow-y-auto">
            <div
              key={current.id}
              className="veyra-enter mx-auto w-full max-w-3xl px-5 py-6 sm:px-8 lg:px-10 lg:py-9"
            >
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
                  {icon}
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className="veyra-eyebrow">{current.eyebrow}</p>
                  <h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-[-0.035em] text-ink sm:text-[30px]">
                    {current.title}
                  </h1>
                </div>
              </div>
              <p className="mt-3 max-w-2xl text-[13px] leading-6 text-ink-soft">
                {current.description}
              </p>

              <div className="mt-6">{children}</div>

              {notice && (
                <p
                  role="status"
                  className="mt-4 flex gap-2 rounded-xl border border-success/20 bg-success-surface p-3 text-sm text-success"
                >
                  <Check size={16} className="mt-0.5 shrink-0" />
                  <span>{notice}</span>
                </p>
              )}
              {error && (
                <p
                  role="alert"
                  className="mt-4 flex gap-2 rounded-xl border border-danger/25 bg-danger-surface p-3 text-sm text-danger"
                >
                  <CircleAlert size={16} className="mt-0.5 shrink-0" />
                  <span>{error}</span>
                </p>
              )}

              {footer && <div className="mt-4">{footer}</div>}
            </div>
          </div>

          <footer className="shrink-0 border-t border-line bg-surface px-5 py-3.5 sm:px-8">
            <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {onBack ? (
                  <button
                    type="button"
                    className="rounded-lg px-3 py-2 text-sm text-ink-soft transition-colors hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                    onClick={onBack}
                    disabled={busy}
                  >
                    Back
                  </button>
                ) : (
                  <span className="hidden text-[11px] text-ink-faint sm:inline">
                    You can change these choices later.
                  </span>
                )}
                {saved && (
                  <span className="hidden items-center gap-1 text-[11px] text-ink-faint sm:flex">
                    <Check size={12} className="text-success" /> Progress saved
                  </span>
                )}
              </div>
              {onContinue && (
                <Button onClick={onContinue} disabled={continueDisabled || busy} loading={busy}>
                  {continueLabel}
                  {!busy && <ArrowRight size={16} />}
                </Button>
              )}
            </div>
            <p className="mx-auto mt-2 hidden max-w-3xl items-center gap-1.5 text-[11px] text-ink-faint sm:flex">
              <Info size={12} /> Nothing in this wizard changes your OS permissions without a
              click.
            </p>
          </footer>
        </section>
      </div>
    </main>
  );
}
