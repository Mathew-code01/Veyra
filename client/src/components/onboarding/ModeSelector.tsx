// client/src/components/onboarding/ModeSelector.tsx

import { Check, Cloud, Cpu, KeyRound, type LucideIcon } from "lucide-react";

import {
  ONBOARDING_MODES,
  type OnboardingMode,
} from "@/pages/Onboarding/onboardingFlow";

interface ModeDetail {
  readonly id: OnboardingMode;
  readonly icon: LucideIcon;
  readonly title: string;
  readonly summary: string;
  readonly points: readonly string[];
}

const DETAILS: Record<OnboardingMode, ModeDetail> = {
  cloud: {
    id: "cloud",
    icon: Cloud,
    title: "VEYRA Cloud",
    summary: "AI assistance through your VEYRA account (subscription or credits).",
    points: [
      "Requires signing in during setup.",
      "Cloud execution stays off until your account policy and explicit consent allow it.",
      "Billing and usage are controlled on the Account page, not in this wizard.",
    ],
  },
  byok: {
    id: "byok",
    icon: KeyRound,
    title: "Your own keys (BYOK)",
    summary: "Connect providers you choose, with keys stored on this device.",
    points: [
      "Add keys later in Settings — no key is requested here.",
      "Keys are encrypted with OS-backed storage and never returned to the interface; only a masked hint is shown.",
      "Verification is a health check only; external requests still require the app's processing policy.",
    ],
  },
  local: {
    id: "local",
    icon: Cpu,
    title: "Local on this device",
    summary: "Run verified model packages from the built-in catalogue on this computer.",
    points: [
      "No account or cloud sign-in needed.",
      "Hardware details stay on this device. No speed is promised unless it has been measured.",
      "Model downloads come from the catalogue and are checksum-verified in the main process.",
    ],
  },
};

interface ModeSelectorProps {
  readonly selected: readonly OnboardingMode[];
  readonly onChange: (modes: OnboardingMode[]) => void;
  readonly disabled?: boolean;
}

export function ModeSelector({ selected, onChange, disabled = false }: ModeSelectorProps) {
  const toggle = (mode: OnboardingMode) => {
    if (disabled) return;
    onChange(
      selected.includes(mode)
        ? selected.filter((item) => item !== mode)
        : ONBOARDING_MODES.filter((item) => item === mode || selected.includes(item)),
    );
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {ONBOARDING_MODES.map((id) => {
          const detail = DETAILS[id];
          const Icon = detail.icon;
          const active = selected.includes(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => toggle(id)}
              className={`relative flex h-full flex-col rounded-xl border bg-white/80 p-4 text-left shadow-[0_12px_36px_-28px_rgba(24,32,68,0.34)] backdrop-blur-xl transition-colors focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                active
                  ? "border-indigo-300 bg-indigo-50/70 ring-1 ring-indigo-200"
                  : "border-slate-200 hover:border-indigo-200 hover:bg-indigo-50/30"
              } disabled:pointer-events-none disabled:opacity-60`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className={`grid h-9 w-9 place-items-center rounded-xl ${active ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"}`}>
                  <Icon size={18} />
                </span>
                <span className={`grid h-5 w-5 place-items-center rounded-full border ${active ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300"}`}>
                  {active && <Check size={12} />}
                </span>
              </div>
              <h2 className="mt-3 text-sm font-semibold text-slate-900">{detail.title}</h2>
              <p className="mt-1 text-xs leading-5 text-slate-600">{detail.summary}</p>
              <ul className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                {detail.points.map((point) => (
                  <li key={point} className="flex gap-1.5 text-[11px] leading-4 text-slate-500">
                    <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-indigo-400" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </button>
          );
        })}
      </div>
      <p className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
        An active subscription is standalone. Without one, choose up to two of Cloud, BYOK and Local. VEYRA Platform validates every mode change made on the Account page; this wizard only stores a local preference.
      </p>
    </div>
  );
}
