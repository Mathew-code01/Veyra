/**
 * VEYRA usage-mode rules. The Platform API is authoritative; this shared
 * validator mirrors its rules so the Desktop can reject invalid combinations
 * before writing them back and so both clients show the same restrictions.
 */

export interface AiModeSelection {
  subscription: boolean;
  credits: boolean;
  byok: boolean;
  local: boolean;
}

export type AiModeValidation =
  | { ok: true }
  | { ok: false; code: 'SUBSCRIPTION_MODE_CONFLICT' | 'TOO_MANY_MODES' | 'NO_MODE_SELECTED' };

export function validateAiModeSelection(value: unknown): AiModeValidation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, code: 'NO_MODE_SELECTED' };
  }
  const mode = value as Partial<AiModeSelection>;
  const flags = {
    subscription: mode.subscription === true,
    credits: mode.credits === true,
    byok: mode.byok === true,
    local: mode.local === true,
  };

  if (flags.subscription) {
    const others = flags.credits || flags.byok || flags.local;
    return others ? { ok: false, code: 'SUBSCRIPTION_MODE_CONFLICT' } : { ok: true };
  }

  const selected = [flags.credits, flags.byok, flags.local].filter(Boolean).length;
  if (selected === 0) return { ok: false, code: 'NO_MODE_SELECTED' };
  if (selected > 2) return { ok: false, code: 'TOO_MANY_MODES' };
  return { ok: true };
}

export const AI_MODE_RULE_TEXT =
  'An active subscription is standalone. Without one, choose up to two of credits, BYOK and local AI.';
