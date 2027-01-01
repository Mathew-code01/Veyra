import { describe, expect, it } from "vitest";

import { ProviderOperationTracker } from "../../../desktop/main/providerOperationTracker";

describe("ProviderOperationTracker", () => {
  it("prevents duplicate checks and cancels only validation-phase operations", async () => {
    const tracker = new ProviderOperationTracker();
    const first = tracker.begin("profile-1", "openai");

    expect(first).toBeDefined();
    expect(tracker.begin("profile-1", "openai")).toBeUndefined();
    expect(tracker.getStatus()).toEqual({ activeCount: 1, cancellable: true });

    const idle = tracker.waitForIdle();
    expect(tracker.cancelValidations()).toBe(1);
    expect(first?.signal.aborted).toBe(true);

    let resolved = false;
    void idle.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    first?.finish();
    await idle;
    expect(tracker.getStatus()).toEqual({ activeCount: 0, cancellable: false });
  });

  it("does not offer cancellation once secure credential storage begins", () => {
    const tracker = new ProviderOperationTracker();
    const operation = tracker.begin("profile-1", "anthropic");

    operation?.markStoring();

    expect(tracker.getStatus()).toEqual({ activeCount: 1, cancellable: false });
    expect(tracker.cancelValidations()).toBe(0);
    expect(operation?.signal.aborted).toBe(false);
    operation?.finish();
  });

  it("offers cancellation when validation can be cancelled alongside storage", () => {
    const tracker = new ProviderOperationTracker();
    const validating = tracker.begin("profile-1", "openai");
    const storing = tracker.begin("profile-1", "anthropic");

    storing?.markStoring();

    expect(tracker.getStatus()).toEqual({ activeCount: 2, cancellable: true });
    expect(tracker.cancelValidations()).toBe(1);
    expect(validating?.signal.aborted).toBe(true);
    expect(storing?.signal.aborted).toBe(false);
    validating?.finish();
    storing?.finish();
  });

  it("rejects new operations after shutdown begins", () => {
    const tracker = new ProviderOperationTracker();
    tracker.stopAccepting();

    expect(tracker.begin("profile-1", "gemini")).toBeUndefined();
  });
});
