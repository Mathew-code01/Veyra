// ============================================================================
// FILE: desktop/services/onboarding-store.ts
//
// PURPOSE:
// Durable, main-process-owned onboarding state.
//
// The renderer's localStorage can be cleared by a renderer crash, a profile
// reset or a rebuild. Setup progress is therefore stored as a small JSON file
// under Electron's userData directory, validated through the shared schema on
// every read and written atomically so an interrupted write cannot corrupt it.
// ============================================================================

import fs from "node:fs";
import path from "node:path";

import {
  isOnboardingComplete,
  normalizeOnboardingRecord,
  type OnboardingRecord,
} from "../../shared/onboarding/state";

export interface OnboardingStateStore {
  read(): OnboardingRecord | undefined;
  save(input: unknown): OnboardingRecord;
  isComplete(): boolean;
  clear(): void;
}

export class FileOnboardingStateStore implements OnboardingStateStore {
  private readonly filePath: string;

  public constructor(filePath: string) {
    this.filePath = filePath;
  }

  public read(): OnboardingRecord | undefined {
    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, "utf8");
    } catch {
      return undefined;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      const normalized = normalizeOnboardingRecord(parsed);
      return normalized.record;
    } catch {
      // Keep the damaged file for diagnostics instead of deleting user data.
      this.quarantineCorruptFile();
      return undefined;
    }
  }

  public save(input: unknown): OnboardingRecord {
    const normalized = normalizeOnboardingRecord(input);
    if (!normalized.record.startedAt) {
      throw new Error("Onboarding state could not be normalized.");
    }
    this.writeAtomically(normalized.record);
    return normalized.record;
  }

  public isComplete(): boolean {
    return isOnboardingComplete(this.read());
  }

  public clear(): void {
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch {
      // Clearing is best-effort; a read of a stale file is still validated.
    }
  }

  private writeAtomically(record: OnboardingRecord): void {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    fs.renameSync(temporary, this.filePath);
  }

  private quarantineCorruptFile(): void {
    try {
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      fs.renameSync(this.filePath, backup);
    } catch {
      // If the file cannot be moved it will be replaced by the next save.
    }
  }
}
