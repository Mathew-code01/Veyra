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
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top_left,_#eeebff,_#fafaff_48%,_#f5f7fb)] px-4 py-6 text-slate-900 sm:px-6 sm:py-10">
      <div className="mx-auto flex min-h-[calc(100vh-3rem)] max-w-6xl flex-col overflow-hidden rounded-3xl border border-white/80 bg-white/90 shadow-2xl shadow-indigo-950/10 backdrop-blur sm:min-h-[calc(100vh-5rem)]">
        <header className="flex items-center justify-between border-b border-slate-100 px-6 py-5 sm:px-8">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-600 text-lg font-bold text-white">V</span>
            <span className="font-semibold tracking-[.14em]">VEYRA</span>
          </div>
          <span className="text-xs text-slate-500">First-time setup · {current.label}</span>
        </header>

        <div className="grid flex-1 lg:grid-cols-[.8fr_1.2fr]">
          <aside className="relative hidden overflow-hidden bg-gradient-to-br from-[#21165e] via-[#4433a7] to-[#7770e9] p-10 text-white lg:flex lg:flex-col lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[.2em] text-indigo-200">Practice. Prepare. Perform.</p>
              <h2 className="mt-5 max-w-sm text-4xl font-semibold leading-tight">Clearer preparation for what comes next.</h2>
              <p className="mt-4 max-w-sm text-sm leading-6 text-indigo-100">
                Your desktop workspace for focused interview practice, personal context and the AI assistance you choose to enable.
              </p>
            </div>
            <div className="space-y-3">
              <div className="rounded-2xl border border-white/15 bg-white/10 p-5">
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-white/15"><ShieldCheck size={20} /></span>
                  <div>
                    <p className="text-sm font-medium">You stay in control</p>
                    <p className="mt-1 text-xs text-indigo-100">Capture and external requests start only when you choose.</p>
                  </div>
                </div>
              </div>
              <p className="text-xs leading-5 text-indigo-200">
                Setup does not create a cloud request, upload your documents, or enable provider billing.
              </p>
            </div>
          </aside>

          <section className="flex flex-col justify-center px-6 py-8 sm:px-10 lg:px-12">
            <div
              className="flex gap-2"
              role="progressbar"
              aria-label={`Step ${step + 1} of ${total}`}
              aria-valuenow={step + 1}
              aria-valuemin={1}
              aria-valuemax={total}
            >
              {ONBOARDING_STEPS.map((item, index) => (
                <div key={item.id} title={item.label} className="h-1.5 flex-1 rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all motion-reduce:transition-none ${index <= step ? "w-full bg-indigo-600" : "w-0"}`}
                  />
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs font-medium text-slate-500">
              Step {step + 1} of {total} · {ONBOARDING_STEPS.slice(0, step).map((item) => item.label).join(" → ") || "Let's begin"}
            </p>

            <div className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-indigo-700">{icon}</div>
            <p className="mt-6 text-xs font-semibold uppercase tracking-[.18em] text-indigo-600">{current.eyebrow}</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{current.title}</h1>
            <p className="mt-3 max-w-lg text-sm leading-6 text-slate-600">{current.description}</p>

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
                <button className="text-sm text-slate-500 hover:text-slate-900" onClick={onBack} disabled={busy}>
                  Back
                </button>
              ) : (
                <span className="text-xs text-slate-400">You can change these choices later.</span>
              )}
              {onContinue && (
                <Button onClick={onContinue} disabled={continueDisabled || busy} loading={busy}>
                  {continueLabel}
                  {!busy && <ArrowRight size={16} />}
                </Button>
              )}
            </div>
            <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-400">
              <Info size={12} /> Nothing in this wizard changes your OS permissions without a click.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
