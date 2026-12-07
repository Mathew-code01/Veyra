// client/src/components/onboarding/OnboardingShell.tsx

import type { ReactNode } from "react";
import { ArrowRight, Check, CircleAlert, Info, ShieldCheck } from "lucide-react";

import brandMark from "@/assets/veyra-mark.svg";
import { Button } from "@/components/ui/Button";
import { ONBOARDING_STEPS } from "@/pages/Onboarding/onboardingFlow";

interface OnboardingShellProps {
  readonly step: number;
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly error?: string;
  readonly notice?: string;
  readonly busy?: boolean;
  readonly onBack?: () => void;
  readonly onContinue?: () => void;
  readonly continueLabel?: string;
  readonly continueDisabled?: boolean;
  readonly footer?: ReactNode;
}

export function OnboardingShell({
  step,
  icon,
  children,
  error,
  notice,
  busy = false,
  onBack,
  onContinue,
  continueLabel = "Continue",
  continueDisabled = false,
  footer,
}: OnboardingShellProps) {
  const current = ONBOARDING_STEPS[step] ?? ONBOARDING_STEPS[0];
  const total = ONBOARDING_STEPS.length;

  return (
    <main className="min-h-screen bg-background px-3 py-3 text-ink sm:px-5 sm:py-5 lg:px-8 lg:py-7">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-[1320px] flex-col overflow-hidden rounded-[22px] border border-line bg-surface shadow-[0_24px_80px_-38px_rgba(32,27,54,.35)] sm:min-h-[calc(100vh-2.5rem)] lg:min-h-[calc(100vh-3.5rem)]">
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <img src={brandMark} alt="" className="h-8 w-8" />
            <span className="text-[12px] font-semibold tracking-[.16em] text-ink">
              VEYRA <span className="ml-1 font-normal tracking-normal text-ink-faint">/ setup</span>
            </span>
          </div>
          <span className="text-[11px] text-ink-faint sm:text-xs">
            First-time setup <span className="px-1 text-line-strong">/</span> {current.label}
          </span>
        </header>

        <div className="grid flex-1 lg:grid-cols-[.85fr_1.15fr]">
          <aside className="relative hidden overflow-hidden bg-[#26243a] p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-12">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="absolute -right-28 -top-24 h-[470px] w-[470px] rounded-full border border-white/[0.09]" />
              <div className="absolute -right-12 -top-8 h-[330px] w-[330px] rounded-full border border-white/[0.09]" />
              <div className="absolute bottom-[-100px] left-[-80px] h-[300px] w-[300px] rounded-full bg-brand/25 blur-3xl" />
            </div>

            <div className="relative">
              <div className="flex items-center gap-3">
                <img src={brandMark} alt="" className="h-10 w-10" />
                <div>
                  <p className="text-sm font-semibold tracking-[0.14em]">VEYRA</p>
                  <p className="text-[10px] tracking-[0.1em] text-white/45">INTERVIEW STUDIO</p>
                </div>
              </div>
              <p className="mt-10 text-[10px] font-semibold uppercase tracking-[.2em] text-[#c4bdeb]">
                Practice. Prepare. Perform.
              </p>
              <h2 className="mt-4 max-w-sm text-[34px] font-medium leading-[1.1] tracking-[-.04em]">
                A steadier start to your next interview.
              </h2>
              <p className="mt-4 max-w-sm text-sm leading-6 text-white/65">
                Your desktop workspace for focused practice, personal context and the AI assistance you choose
                to enable.
              </p>
            </div>

            <nav aria-label="Setup progress" className="relative my-8">
              <ol className="space-y-1">
                {ONBOARDING_STEPS.map((item, index) => {
                  const done = index < step;
                  const active = index === step;
                  return (
                    <li
                      key={item.id}
                      aria-current={active ? "step" : undefined}
                      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${
                        active ? "bg-white/[0.07]" : ""
                      }`}
                    >
                      <span
                        className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold ${
                          done
                            ? "border-transparent bg-white/15 text-white"
                            : active
                              ? "border-[#9a8bea] bg-[#6f5fd0] text-white"
                              : "border-white/20 text-white/45"
                        }`}
                      >
                        {done ? <Check size={13} /> : index + 1}
                      </span>
                      <span
                        className={`text-sm ${
                          active ? "font-medium text-white" : done ? "text-white/60" : "text-white/40"
                        }`}
                      >
                        {item.label}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </nav>

            <div className="relative space-y-3">
              <div className="rounded-[14px] border border-white/10 bg-white/[0.06] p-4 backdrop-blur-sm">
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-[11px] bg-white/[0.1] text-[#d0c9f5]">
                    <ShieldCheck size={18} />
                  </span>
                  <div>
                    <p className="text-sm font-medium">You stay in control</p>
                    <p className="mt-1 text-xs leading-5 text-white/60">
                      Capture and external requests start only when you choose.
                    </p>
                  </div>
                </div>
              </div>
              <p className="text-[11px] leading-5 text-white/45">
                Setup does not create a cloud request, upload your documents, or enable provider billing.
              </p>
            </div>
          </aside>

          <section className="flex flex-col justify-center px-5 py-7 sm:px-10 sm:py-10 lg:px-12 xl:px-16">
            <div
              className="flex gap-2"
              role="progressbar"
              aria-label={`Step ${step + 1} of ${total}`}
              aria-valuenow={step + 1}
              aria-valuemin={1}
              aria-valuemax={total}
            >
              {ONBOARDING_STEPS.map((item, index) => (
                <div key={item.id} title={item.label} className="h-1 flex-1 rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full bg-brand transition-all duration-300 motion-reduce:transition-none ${
                      index <= step ? "w-full" : "w-0"
                    }`}
                  />
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] font-medium text-ink-faint">
              Step {step + 1} of {total} <span className="px-1 text-line-strong">/</span>{" "}
              {ONBOARDING_STEPS.slice(0, step)
                .map((item) => item.label)
                .join(" → ") || "Let's begin"}
            </p>

            <div className="mt-7 grid h-11 w-11 place-items-center rounded-[13px] bg-brand-soft text-brand-strong">
              {icon}
            </div>
            <p className="veyra-eyebrow mt-5">{current.eyebrow}</p>
            <h1 className="veyra-title mt-2">{current.title}</h1>
            <p className="veyra-subtitle mt-3 max-w-lg">{current.description}</p>

            <div className="mt-6">{children}</div>

            {notice && (
              <p
                role="status"
                className="mt-4 flex gap-2 rounded-lg border border-[#cfe9dc] bg-success-surface p-3 text-sm text-success"
              >
                <Check size={16} className="mt-0.5 shrink-0" />
                <span>{notice}</span>
              </p>
            )}
            {error && (
              <p
                role="alert"
                className="mt-4 flex gap-2 rounded-lg border border-[#f2d3d3] bg-danger-surface p-3 text-sm text-danger"
              >
                <CircleAlert size={16} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </p>
            )}

            {footer}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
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
                <span className="text-[11px] text-ink-faint">You can change these choices later.</span>
              )}
              {onContinue && (
                <Button onClick={onContinue} disabled={continueDisabled || busy} loading={busy}>
                  {continueLabel}
                  {!busy && <ArrowRight size={16} />}
                </Button>
              )}
            </div>
            <p className="mt-4 flex items-center gap-1.5 text-[11px] text-ink-faint">
              <Info size={12} /> Nothing in this wizard changes your OS permissions without a click.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
