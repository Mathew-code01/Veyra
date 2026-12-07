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
      "Keys use OS-backed storage and are never returned to the interface; only a masked hint is shown.",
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
  const atLimit = selected.length >= 2;

  const toggle = (mode: OnboardingMode) => {
    if (disabled) return;
    const isSelected = selected.includes(mode);
    if (!isSelected && atLimit) return;
    onChange(
      isSelected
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
          const blocked = !active && atLimit;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              aria-disabled={disabled || blocked}
              disabled={disabled || blocked}
              onClick={() => toggle(id)}
              className={`relative flex h-full flex-col rounded-xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                active
                  ? "border-brand-line bg-brand-soft/80 ring-1 ring-brand-line"
                  : "border-line bg-surface hover:border-brand-line hover:bg-brand-soft/30"
              } disabled:cursor-not-allowed disabled:opacity-60`}
            >
              <div className="flex items-start justify-between gap-2">
                <span
                  className={`grid h-9 w-9 place-items-center rounded-xl ${
                    active ? "bg-brand text-white" : "bg-muted text-ink-soft"
                  }`}
                >
                  <Icon size={18} />
                </span>
                <span
                  className={`grid h-5 w-5 place-items-center rounded-full border ${
                    active ? "border-brand bg-brand text-white" : "border-line-strong"
                  }`}
                >
                  {active && <Check size={12} />}
                </span>
              </div>
              <h2 className="mt-3 text-sm font-semibold text-ink">{detail.title}</h2>
              <p className="mt-1 text-xs leading-5 text-ink-soft">{detail.summary}</p>
              <ul className="mt-3 space-y-1.5 border-t border-line pt-3">
                {detail.points.map((point) => (
                  <li key={point} className="flex gap-1.5 text-[11px] leading-4 text-ink-faint">
                    <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-brand/70" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </button>
          );
        })}
      </div>
      <div className="rounded-lg border border-line bg-surface-soft p-3 text-xs leading-5 text-ink-soft">
        <p>
          Choose one or two paths. An active subscription is standalone and is managed on the Account page;
          this wizard only stores a local preference.
        </p>
        <p className={`mt-1.5 font-medium ${selected.length === 0 ? "text-warning" : "text-brand-strong"}`}>
          {selected.length === 0
            ? "Select at least one way to run AI assistance."
            : `${selected.length} of 2 selected${atLimit ? " — deselect one to switch." : "."}`}
        </p>
      </div>
    </div>
  );
}
