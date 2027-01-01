export type CloseConfirmationAction =
  "stay" | "minimize" | "quit" | "cancel-provider-and-quit" | "wait-and-quit";
export type CloseConfirmationState =
  "active" | "provider-cancellable" | "provider-waiting" | "unknown";

export interface ProviderOperationCloseStatus {
  readonly activeCount: number;
  readonly cancellable: boolean;
}

export interface CloseGuardWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  minimize(): void;
}

interface CloseGuardEvent {
  preventDefault(): void;
}

export interface ApplicationCloseGuardOptions {
  readonly getActiveSessionCount: () => number;
  readonly getProviderOperationStatus?: () => ProviderOperationCloseStatus;
  readonly cancelProviderOperations?: () => number;
  readonly waitForProviderOperations?: () => Promise<void>;
  readonly showConfirmation: (
    window: CloseGuardWindow | null,
    state: CloseConfirmationState,
  ) => Promise<CloseConfirmationAction>;
  readonly quit: () => void;
  readonly onError: (message: string, error: unknown) => void;
}

export class ApplicationCloseGuard {
  private promptInFlight = false;
  private quitApproved = false;

  public constructor(private readonly options: ApplicationCloseGuardOptions) {}

  public get isQuitApproved(): boolean {
    return this.quitApproved;
  }

  public handleMainWindowClose(
    event: CloseGuardEvent,
    window: CloseGuardWindow,
  ): void {
    this.intercept(event, window);
  }

  public handleBeforeQuit(
    event: CloseGuardEvent,
    window: CloseGuardWindow | null,
  ): boolean {
    return this.intercept(event, window);
  }

  private intercept(
    event: CloseGuardEvent,
    window: CloseGuardWindow | null,
  ): boolean {
    if (this.quitApproved) {
      return false;
    }

    if (this.promptInFlight) {
      event.preventDefault();
      return true;
    }

    let state: CloseConfirmationState;
    try {
      const activeSessionCount = this.options.getActiveSessionCount();
      if (!Number.isSafeInteger(activeSessionCount) || activeSessionCount < 0) {
        throw new Error("Active session count is invalid.");
      }
      const providerStatus = this.options.getProviderOperationStatus?.() ?? {
        activeCount: 0,
        cancellable: false,
      };
      if (
        !Number.isSafeInteger(providerStatus.activeCount) ||
        providerStatus.activeCount < 0
      ) {
        throw new Error("Provider operation count is invalid.");
      }
      if (activeSessionCount === 0 && providerStatus.activeCount === 0) {
        return false;
      }
      state =
        activeSessionCount > 0
          ? "active"
          : providerStatus.cancellable
            ? "provider-cancellable"
            : "provider-waiting";
    } catch (error) {
      this.options.onError(
        "Unable to verify active interview sessions.",
        error,
      );
      state = "unknown";
    }

    event.preventDefault();
    this.promptInFlight = true;
    void this.resolvePrompt(window, state);
    return true;
  }

  private async resolvePrompt(
    window: CloseGuardWindow | null,
    state: CloseConfirmationState,
  ): Promise<void> {
    try {
      const action = await this.options.showConfirmation(window, state);
      if (action === "quit") {
        await this.quitAfterProviderOperations();
      } else if (action === "cancel-provider-and-quit") {
        this.options.cancelProviderOperations?.();
        await this.quitAfterProviderOperations();
      } else if (action === "wait-and-quit") {
        await this.quitAfterProviderOperations();
      } else if (action === "minimize") {
        if (window && !window.isDestroyed()) {
          window.minimize();
        }
      } else {
        this.focusWindow(window);
      }
    } catch (error) {
      this.options.onError("Close confirmation could not be displayed.", error);
      this.focusWindow(window);
    } finally {
      this.promptInFlight = false;
    }
  }

  private async quitAfterProviderOperations(): Promise<void> {
    await this.options.waitForProviderOperations?.();
    this.quitApproved = true;
    this.options.quit();
  }

  private focusWindow(window: CloseGuardWindow | null): void {
    if (!window || window.isDestroyed()) {
      return;
    }
    if (window.isMinimized()) {
      window.restore();
    }
    window.show();
    window.focus();
  }
}
