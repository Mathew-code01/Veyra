import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FileOnboardingStateStore } from "../../../desktop/services/onboarding-store";
import {
  completeCurrentStep,
  completeOnboardingRecord,
  createOnboardingRecord,
  withModes,
} from "../../../shared/onboarding/state";

let directory: string;
let filePath: string;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "veyra-onboarding-"));
  filePath = path.join(directory, "onboarding-state.json");
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

describe("FileOnboardingStateStore", () => {
  it("returns undefined when no setup file exists yet", () => {
    const store = new FileOnboardingStateStore(filePath);
    expect(store.read()).toBeUndefined();
    expect(store.isComplete()).toBe(false);
  });

  it("round-trips progress and resumes after a restart", () => {
    const store = new FileOnboardingStateStore(filePath);
    let record = createOnboardingRecord(new Date("2026-12-15T10:00:00.000Z"));
    record = withModes(record, ["byok"], new Date("2026-12-15T10:01:00.000Z"));
    record = completeCurrentStep(record, new Date("2026-12-15T10:02:00.000Z"));
    record = completeCurrentStep(record, new Date("2026-12-15T10:03:00.000Z"));
    store.save(record);

    // A brand-new store instance simulates the next app launch.
    const relaunched = new FileOnboardingStateStore(filePath);
    const loaded = relaunched.read();
    expect(loaded?.step).toBe(2);
    expect(loaded?.completedSteps).toEqual(["welcome", "account"]);
    expect(loaded?.modes).toEqual(["byok"]);
    expect(relaunched.isComplete()).toBe(false);
    expect(fs.existsSync(`${filePath}.${process.pid}.tmp`)).toBe(false);
  });

  it("accepts normalized input and persists completion", () => {
    const store = new FileOnboardingStateStore(filePath);
    const record = completeOnboardingRecord(
      withModes(createOnboardingRecord(new Date("2026-12-15T10:00:00.000Z")), ["local"]),
      new Date("2026-12-15T10:05:00.000Z"),
    );
    const saved = store.save(record);
    expect(saved.completedAt).toBe("2026-12-15T10:05:00.000Z");
    expect(store.isComplete()).toBe(true);
    expect(JSON.parse(fs.readFileSync(filePath, "utf8")).version).toBe(2);
  });

  it("quarantines a corrupt file instead of crashing startup", () => {
    fs.writeFileSync(filePath, "{ not valid json", "utf8");
    const store = new FileOnboardingStateStore(filePath);

    expect(store.read()).toBeUndefined();

    const files = fs.readdirSync(directory);
    expect(files.some((name) => name.startsWith("onboarding-state.json.corrupt-"))).toBe(true);
    expect(files.includes("onboarding-state.json")).toBe(false);
    expect(store.isComplete()).toBe(false);

    // Saving after a corrupt read creates a clean file.
    store.save(createOnboardingRecord(new Date("2026-12-15T10:00:00.000Z")));
    expect(store.read()?.step).toBe(0);
  });

  it("repairs an outdated or tampered record on read", () => {
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        version: 1,
        step: 4,
        completedSteps: ["welcome"],
        modes: ["local", "not-a-mode"],
      }),
      "utf8",
    );
    const store = new FileOnboardingStateStore(filePath);
    // Version 1 is not the v2 schema, so it becomes a fresh record.
    expect(store.read()?.step).toBe(0);
    expect(store.isComplete()).toBe(false);
  });

  it("clears the stored file without touching other files", () => {
    const store = new FileOnboardingStateStore(filePath);
    store.save(completeOnboardingRecord(createOnboardingRecord()));
    const keep = path.join(directory, "keep.txt");
    fs.writeFileSync(keep, "keep", "utf8");
    store.clear();
    expect(store.read()).toBeUndefined();
    expect(fs.existsSync(keep)).toBe(true);
  });
});
