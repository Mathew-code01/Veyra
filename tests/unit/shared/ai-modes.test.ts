import { describe, it, expect } from "vitest";
import { validateAiModeSelection } from "../../../shared/validation/aiModes";

describe("VEYRA usage-mode rules", () => {
  it("allows a standalone subscription", () => {
    expect(validateAiModeSelection({ subscription: true, credits: false, byok: false, local: false })).toEqual({ ok: true });
  });

  it("rejects a subscription combined with any other mode", () => {
    const result = validateAiModeSelection({ subscription: true, credits: true, byok: false, local: false });
    expect(result).toEqual({ ok: false, code: "SUBSCRIPTION_MODE_CONFLICT" });
  });

  it("allows each single non-subscription mode", () => {
    for (const mode of ["credits", "byok", "local"] as const) {
      const selection = { subscription: false, credits: false, byok: false, local: false, [mode]: true };
      expect(validateAiModeSelection(selection)).toEqual({ ok: true });
    }
  });

  it("allows each permitted two-mode combination", () => {
    const combinations = [
      { credits: true, byok: true, local: false },
      { credits: true, byok: false, local: true },
      { credits: false, byok: true, local: true },
    ];
    for (const combination of combinations) {
      expect(validateAiModeSelection({ subscription: false, ...combination })).toEqual({ ok: true });
    }
  });

  it("rejects all three non-subscription modes and an empty selection", () => {
    expect(validateAiModeSelection({ subscription: false, credits: true, byok: true, local: true })).toEqual({ ok: false, code: "TOO_MANY_MODES" });
    expect(validateAiModeSelection({ subscription: false, credits: false, byok: false, local: false })).toEqual({ ok: false, code: "NO_MODE_SELECTED" });
    expect(validateAiModeSelection(null)).toEqual({ ok: false, code: "NO_MODE_SELECTED" });
  });
});
