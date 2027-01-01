import { describe, expect, it, vi } from "vitest";

import {
  ApplicationCloseGuard,
  type CloseConfirmationAction,
  type CloseConfirmationState,
  type CloseGuardWindow,
} from "../../../desktop/main/applicationCloseGuard";

function makeWindow() {
  return {
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    minimize: vi.fn(),
  } satisfies CloseGuardWindow;
}

function makeEvent() {
  return { preventDefault: vi.fn() };
}

function makeGuard(
  options: {
    activeSessionCount?: () => number;
    providerOperationStatus?: () => {
      readonly activeCount: number;
      readonly cancellable: boolean;
    };
    cancelProviderOperations?: () => number;
    waitForProviderOperations?: () => Promise<void>;
    confirmation?: (
      state: CloseConfirmationState,
    ) => Promise<CloseConfirmationAction>;
  } = {},
) {
  const showConfirmation = vi.fn(
    async (_window: CloseGuardWindow | null, state: CloseConfirmationState) =>
      options.confirmation
        ? options.confirmation(state)
        : ("stay" as CloseConfirmationAction),
  );
  const quit = vi.fn();
  const onError = vi.fn();
  const guard = new ApplicationCloseGuard({
    getActiveSessionCount: options.activeSessionCount ?? (() => 0),
    getProviderOperationStatus: options.providerOperationStatus,
    cancelProviderOperations: options.cancelProviderOperations,
    waitForProviderOperations: options.waitForProviderOperations,
    showConfirmation,
    quit,
    onError,
  });
  return { guard, showConfirmation, quit, onError };
}

describe("ApplicationCloseGuard", () => {
  it("allows closing when there are no active sessions", () => {
    const { guard, showConfirmation } = makeGuard();
    const event = makeEvent();

    guard.handleMainWindowClose(event, makeWindow());

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(showConfirmation).not.toHaveBeenCalled();
  });

  it("keeps the dashboard open when the user cancels an active-session close", async () => {
    const { guard, showConfirmation } = makeGuard({
      activeSessionCount: () => 1,
    });
    const event = makeEvent();
    const window = makeWindow();

    guard.handleMainWindowClose(event, window);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(window.focus).toHaveBeenCalledOnce());
    expect(showConfirmation).toHaveBeenCalledWith(window, "active");
  });

  it("minimises the dashboard without approving application quit", async () => {
    const { guard, showConfirmation, quit } = makeGuard({
      activeSessionCount: () => 1,
      confirmation: async () => "minimize",
    });
    const event = makeEvent();
    const window = makeWindow();

    guard.handleMainWindowClose(event, window);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(window.minimize).toHaveBeenCalledOnce());
    expect(quit).not.toHaveBeenCalled();
    expect(guard.isQuitApproved).toBe(false);
  });

  it("allows explicit quit only after the close prompt is confirmed", async () => {
    const { guard, quit } = makeGuard({
      activeSessionCount: () => 1,
      confirmation: async () => "quit",
    });
    const event = makeEvent();

    expect(guard.handleBeforeQuit(event, null)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
    expect(guard.isQuitApproved).toBe(true);

    const approvedQuitEvent = makeEvent();
    expect(guard.handleBeforeQuit(approvedQuitEvent, null)).toBe(false);
    expect(approvedQuitEvent.preventDefault).not.toHaveBeenCalled();
  });

  it("deduplicates rapid close requests while a confirmation is open", async () => {
    let resolveConfirmation: (
      action: CloseConfirmationAction,
    ) => void = () => {};
    const { guard, showConfirmation } = makeGuard({
      activeSessionCount: () => 1,
      confirmation: () =>
        new Promise((resolve) => {
          resolveConfirmation = resolve;
        }),
    });
    const firstEvent = makeEvent();
    const secondEvent = makeEvent();
    const window = makeWindow();

    guard.handleMainWindowClose(firstEvent, window);
    expect(guard.handleBeforeQuit(secondEvent, window)).toBe(true);
    expect(firstEvent.preventDefault).toHaveBeenCalledOnce();
    expect(secondEvent.preventDefault).toHaveBeenCalledOnce();
    expect(showConfirmation).toHaveBeenCalledOnce();

    resolveConfirmation("stay");
    await vi.waitFor(() => expect(window.focus).toHaveBeenCalledOnce());
  });

  it("fails closed and prompts when active-session status cannot be read", async () => {
    const { guard, showConfirmation, onError } = makeGuard({
      activeSessionCount: () => {
        throw new Error("database unavailable");
      },
    });
    const event = makeEvent();

    guard.handleMainWindowClose(event, makeWindow());

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(showConfirmation).toHaveBeenCalledWith(
        expect.anything(),
        "unknown",
      ),
    );
  });

  it("cancels provider validation and waits for it to settle before quitting", async () => {
    let releaseWait: () => void = () => {};
    const cancelProviderOperations = vi.fn(() => 1);
    const waitForProviderOperations = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseWait = resolve;
        }),
    );
    const { guard, quit, showConfirmation } = makeGuard({
      providerOperationStatus: () => ({ activeCount: 1, cancellable: true }),
      cancelProviderOperations,
      waitForProviderOperations,
      confirmation: async () => "cancel-provider-and-quit",
    });
    const event = makeEvent();

    guard.handleBeforeQuit(event, null);

    await vi.waitFor(() =>
      expect(waitForProviderOperations).toHaveBeenCalledOnce(),
    );
    expect(showConfirmation).toHaveBeenCalledWith(null, "provider-cancellable");
    expect(cancelProviderOperations).toHaveBeenCalledOnce();
    expect(quit).not.toHaveBeenCalled();

    releaseWait();
    await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
    expect(guard.isQuitApproved).toBe(true);
  });

  it("waits for non-cancellable secure storage before quitting", async () => {
    let releaseWait: () => void = () => {};
    const waitForProviderOperations = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseWait = resolve;
        }),
    );
    const { guard, quit, showConfirmation } = makeGuard({
      providerOperationStatus: () => ({ activeCount: 1, cancellable: false }),
      waitForProviderOperations,
      confirmation: async () => "wait-and-quit",
    });

    guard.handleBeforeQuit(makeEvent(), null);

    await vi.waitFor(() =>
      expect(waitForProviderOperations).toHaveBeenCalledOnce(),
    );
    expect(showConfirmation).toHaveBeenCalledWith(null, "provider-waiting");
    expect(quit).not.toHaveBeenCalled();

    releaseWait();
    await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
  });
});
