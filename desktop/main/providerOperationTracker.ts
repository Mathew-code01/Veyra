export type ProviderOperationPhase = "validating" | "storing";

export interface ProviderOperationStatus {
  readonly activeCount: number;
  readonly cancellable: boolean;
}

export interface ProviderOperationLease {
  readonly signal: AbortSignal;
  markStoring(): void;
  finish(): void;
}

interface ProviderOperationRecord {
  readonly key: string;
  readonly controller: AbortController;
  phase: ProviderOperationPhase;
}

export class ProviderOperationTracker {
  private readonly operations = new Map<string, ProviderOperationRecord>();
  private readonly idleWaiters = new Set<() => void>();
  private accepting = true;

  public begin(
    profileId: string,
    providerId: string,
  ): ProviderOperationLease | undefined {
    if (!this.accepting) {
      return undefined;
    }

    const key = `${profileId}\u0000${providerId}`;
    if (this.operations.has(key)) {
      return undefined;
    }

    const record: ProviderOperationRecord = {
      key,
      controller: new AbortController(),
      phase: "validating",
    };
    this.operations.set(key, record);

    let finished = false;
    return {
      signal: record.controller.signal,
      markStoring: () => {
        if (this.operations.get(key) === record) {
          record.phase = "storing";
        }
      },
      finish: () => {
        if (finished) {
          return;
        }
        finished = true;
        if (this.operations.get(key) === record) {
          this.operations.delete(key);
          this.resolveIdleWaiters();
        }
      },
    };
  }

  public getStatus(): ProviderOperationStatus {
    const activeCount = this.operations.size;
    return {
      activeCount,
      cancellable:
        activeCount > 0 &&
        [...this.operations.values()].some(
          (operation) =>
            operation.phase === "validating" &&
            !operation.controller.signal.aborted,
        ),
    };
  }

  public cancelValidations(): number {
    let cancelled = 0;
    for (const operation of this.operations.values()) {
      if (
        operation.phase === "validating" &&
        !operation.controller.signal.aborted
      ) {
        operation.controller.abort();
        cancelled += 1;
      }
    }
    return cancelled;
  }

  public stopAccepting(): void {
    this.accepting = false;
  }

  public waitForIdle(): Promise<void> {
    if (this.operations.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleWaiters.add(resolve);
    });
  }

  private resolveIdleWaiters(): void {
    if (this.operations.size > 0) {
      return;
    }
    for (const resolve of this.idleWaiters) {
      resolve();
    }
    this.idleWaiters.clear();
  }
}
