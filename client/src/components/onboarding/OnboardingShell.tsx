// client/src/components/onboarding/OnboardingShell.tsx

import type { ReactNode } from "react";
import { ArrowRight, Check, CircleAlert, Info, ShieldCheck } from "lucide-react";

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
    <main className="min-h-screen bg-[#f2f2f6] px-3 py-3 text-[#292638] sm:px-5 sm:py-5 lg:px-8 lg:py-7">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-[1320px] flex-col overflow-hidden rounded-[22px] border border-[#e7e6ec] bg-white shadow-[0_24px_80px_-38px_rgba(32,27,54,.35)] sm:min-h-[calc(100vh-2.5rem)] lg:min-h-[calc(100vh-3.5rem)]">
        <header className="flex items-center justify-between border-b border-[#efedf2] px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <img src="./veyra-mark.svg" alt="" className="h-8 w-8 rounded-lg" />
            <span className="text-[12px] font-semibold tracking-[.16em] text-[#33313f]">VEYRA <span className="ml-1 font-normal tracking-normal text-[#96949e]">/ setup</span></span>
          </div>
          <span className="text-[11px] text-[#85838e] sm:text-xs">First-time setup <span className="px-1 text-[#c3c1ca]">/</span> {current.label}</span>
        </header>

        <div className="grid flex-1 lg:grid-cols-[.8fr_1.2fr]">
          <aside className="relative hidden overflow-hidden bg-[#292638] p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-12">
            <div aria-hidden="true" className="pointer-events-none absolute -right-28 -top-24 h-[470px] w-[470px] rounded-full border border-white/[0.09]" />
            <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-8 h-[330px] w-[330px] rounded-full border border-white/[0.09]" />
            <div aria-hidden="true" className="pointer-events-none absolute bottom-[-100px] left-[-80px] h-[300px] w-[300px] rounded-full bg-[#6855c0]/20 blur-3xl" />
            <div>
              <p className="relative text-[10px] font-semibold uppercase tracking-[.2em] text-[#c4bdeb]">Practice. Prepare. Perform.</p>
              <h2 className="relative mt-5 max-w-sm text-[38px] font-medium leading-[1.08] tracking-[-.04em]">A steadier start to your next interview.</h2>
              <p className="relative mt-4 max-w-sm text-sm leading-6 text-white/65">
                Your desktop workspace for focused interview practice, personal context and the AI assistance you choose to enable.
              </p>
            </div>
            <div className="relative space-y-3">
              <div className="rounded-[14px] border border-white/10 bg-white/[0.06] p-5 backdrop-blur-sm">
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-white/[0.1] text-[#d0c9f5]"><ShieldCheck size={19} /></span>
                  <div>
                    <p className="text-sm font-medium">You stay in control</p>
                    <p className="mt-1 text-xs leading-5 text-white/60">Capture and external requests start only when you choose.</p>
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
              <div key={item.id} title={item.label} className="h-1 flex-1 rounded-full bg-[#eeedf2]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 motion-reduce:transition-none ${index <= step ? "w-full bg-[#6352c8]" : "w-0"}`}
                  />
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] font-medium text-[#8a8993]">
              Step {step + 1} of {total} <span className="px-1 text-[#cbc9d1]">/</span> {ONBOARDING_STEPS.slice(0, step).map((item) => item.label).join(" → ") || "Let's begin"}
            </p>

            <div className="mt-7 grid h-11 w-11 place-items-center rounded-[13px] bg-[#f0edfb] text-[#6352c8]">{icon}</div>
            <p className="mt-5 text-[10px] font-semibold uppercase tracking-[.18em] text-[#6352c8]">{current.eyebrow}</p>
            <h1 className="mt-2 text-[26px] font-semibold leading-tight tracking-[-.035em] text-[#2e2c39] sm:text-[32px]">{current.title}</h1>
            <p className="mt-3 max-w-lg text-sm leading-6 text-[#70707c]">{current.description}</p>

            <div className="mt-6">{children}</div>

            {notice && (
              <p role="status" className="mt-4 flex gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                <Check size={16} className="mt-0.5 shrink-0" />
                <span>{notice}</span>
              </p>
            )}
            {error && (
              <p role="alert" className="mt-4 flex gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                <CircleAlert size={16} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </p>
            )}

            {footer}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              {onBack ? (
                  <button className="rounded-lg px-3 py-2 text-sm text-[#777682] transition hover:bg-[#f5f4f8] hover:text-[#302e3b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6352c8]" onClick={onBack} disabled={busy}>
                  Back
                </button>
              ) : (
              <span className="text-[11px] text-[#92919b]">You can change these choices later.</span>
              )}
              {onContinue && (
                <Button onClick={onContinue} disabled={continueDisabled || busy} loading={busy}>
                  {continueLabel}
                  {!busy && <ArrowRight size={16} />}
                </Button>
              )}
            </div>
            <p className="mt-4 flex items-center gap-1.5 text-[11px] text-[#92919b]">
              <Info size={12} /> Nothing in this wizard changes your OS permissions without a click.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
