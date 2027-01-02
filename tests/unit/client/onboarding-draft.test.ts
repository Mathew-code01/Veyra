import { describe, expect, it } from "vitest";

import {
  MODE_PREFERENCE_KEY,
  ONBOARDING_DRAFT_KEY,
  SETUP_COMPLETE_KEY,
  clearOnboardingDraft,
  persistOnboardingPreferences,
  readOnboardingDraft,
  saveOnboardingDraft,
} from "../../../client/src/pages/Onboarding/onboardingFlow";

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

describe("onboarding draft persistence", () => {
  it("saves one versioned record containing only safe setup progress", () => {
    const storage = createStorage();

    expect(
      saveOnboardingDraft({ step: 2, modes: ["byok", "cloud"] }, storage),
    ).toBe(true);

    const serialized = storage.values.get(ONBOARDING_DRAFT_KEY);
    expect(serialized).toBeDefined();
    expect(JSON.parse(serialized ?? "")).toMatchObject({
      version: 1,
      step: 2,
      modes: ["cloud", "byok"],
    });
    expect(serialized).not.toMatch(/secret|password|token|credential/i);
    expect([...storage.values.keys()]).toEqual([ONBOARDING_DRAFT_KEY]);
  });

  it("migrates legacy step and mode keys into the atomic draft record", () => {
    const storage = createStorage({
      "veyra:onboarding-step": "3",
      "veyra:onboarding-draft-modes": JSON.stringify(["local", "unknown"]),
    });

    expect(readOnboardingDraft(storage)).toMatchObject({
      step: 3,
      modes: ["local"],
    });
    expect(storage.values.has(ONBOARDING_DRAFT_KEY)).toBe(true);
    expect(storage.values.has("veyra:onboarding-step")).toBe(false);
    expect(storage.values.has("veyra:onboarding-draft-modes")).toBe(false);
  });

  it("ignores unsupported or invalid draft records", () => {
    const storage = createStorage({
      [ONBOARDING_DRAFT_KEY]: JSON.stringify({
        version: 99,
        step: 999,
        modes: ["cloud"],
        updatedAt: Date.now(),
      }),
    });

    expect(readOnboardingDraft(storage)).toBeNull();
    expect(storage.values.has(ONBOARDING_DRAFT_KEY)).toBe(true);
  });

  it("does not resume an onboarding draft after setup is completed", () => {
    const storage = createStorage({
      [SETUP_COMPLETE_KEY]: "true",
      [ONBOARDING_DRAFT_KEY]: JSON.stringify({
        version: 1,
        step: 2,
        modes: ["local"],
        updatedAt: Date.now(),
      }),
    });

    expect(readOnboardingDraft(storage)).toBeNull();
  });

  it("does not mark setup complete if persistent storage fails", () => {
    const storage = createStorage();
    const failingStorage = {
      ...storage,
      setItem: (key: string, value: string) => {
        if (key === SETUP_COMPLETE_KEY)
          throw new Error("Storage is unavailable");
        storage.setItem(key, value);
      },
    };
    saveOnboardingDraft({ step: 4, modes: ["local"] }, storage);

    expect(persistOnboardingPreferences(["local"], failingStorage)).toBe(false);
    expect(storage.values.has(SETUP_COMPLETE_KEY)).toBe(false);
    expect(storage.values.has(ONBOARDING_DRAFT_KEY)).toBe(true);
  });

  it("clears the draft only after setup preferences are committed", () => {
    const storage = createStorage();
    saveOnboardingDraft({ step: 4, modes: ["local"] }, storage);

    expect(persistOnboardingPreferences(["local"], storage)).toBe(true);
    expect(storage.values.has(SETUP_COMPLETE_KEY)).toBe(true);
    expect(storage.values.get(MODE_PREFERENCE_KEY)).toBe('["local"]');
    expect(storage.values.has(ONBOARDING_DRAFT_KEY)).toBe(false);
  });

  it("reports storage write failures instead of claiming progress was saved", () => {
    const storage = createStorage();
    const failingStorage = {
      ...storage,
      setItem: () => {
        throw new Error("Quota exceeded");
      },
    };

    expect(
      saveOnboardingDraft({ step: 1, modes: ["byok"] }, failingStorage),
    ).toBe(false);
    expect(clearOnboardingDraft(failingStorage)).toBe(true);
  });
});
