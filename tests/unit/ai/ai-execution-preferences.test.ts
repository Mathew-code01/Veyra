import { describe, expect, it } from "vitest";

import { resolveAIExecutionPreference } from "../../../core/ai/AIExecutionPreferences";
import type { ProviderSettingsRepository } from "../../../database/repositories/providerSettingsRepository";
import {
  EXECUTION_MODE_PROVIDER_ID,
  type AiExecutionMode,
} from "../../../database/schema/providerSettings";

interface StubRow {
  readonly providerId: string;
  readonly preferredModel?: string | null;
  readonly executionMode: AiExecutionMode;
}

function makeRepository(rows: readonly StubRow[]): ProviderSettingsRepository {
  return {
    get: (_profileId: string, providerId: string) =>
      rows.find((row) => row.providerId === providerId) as never,
    listByProfile: () => rows as never,
    save: () => undefined,
  } as unknown as ProviderSettingsRepository;
}

function withMode(mode: AiExecutionMode, rows: readonly StubRow[] = []): StubRow[] {
  return [
    { providerId: EXECUTION_MODE_PROVIDER_ID, executionMode: mode },
    ...rows,
  ];
}

describe("resolveAIExecutionPreference", () => {
  it("fails closed to local-only when no settings repository or rows exist", () => {
    expect(resolveAIExecutionPreference({ profileId: "profile-1" })).toEqual({
      ok: true,
      executionMode: "local-only",
      providerName: "local",
    });

    expect(
      resolveAIExecutionPreference({
        repository: makeRepository([]),
        profileId: "profile-1",
      }),
    ).toEqual({
      ok: true,
      executionMode: "local-only",
      providerName: "local",
    });
  });

  it("blocks an explicit cloud provider request under local-only mode", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(
        withMode("local-only", [
          {
            providerId: "gemini",
            preferredModel: "gemini-2.5-flash",
            executionMode: "local-only",
          },
        ]),
      ),
      profileId: "profile-1",
      requestedProvider: "gemini",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/local-only/i);
    }
  });

  it("blocks local execution under cloud-only mode", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(withMode("cloud-only")),
      profileId: "profile-1",
      requestedProvider: "local",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/cloud-only/i);
    }
  });

  it("selects the preferred model for a requested cloud provider in hybrid mode", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(
        withMode("hybrid", [
          {
            providerId: "gemini",
            preferredModel: "gemini-2.5-flash",
            executionMode: "hybrid",
          },
        ]),
      ),
      profileId: "profile-1",
      requestedProvider: "gemini",
    });

    expect(result).toEqual({
      ok: true,
      executionMode: "hybrid",
      providerName: "cloud:gemini",
      model: "gemini-2.5-flash",
      providerId: "gemini",
    });
  });

  it("accepts the canonical cloud:<id> provider prefix", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(
        withMode("hybrid", [
          {
            providerId: "gemini",
            preferredModel: "gemini-2.5-flash",
            executionMode: "hybrid",
          },
        ]),
      ),
      profileId: "profile-1",
      requestedProvider: "cloud:gemini",
    });

    expect(result).toMatchObject({
      ok: true,
      providerName: "cloud:gemini",
      model: "gemini-2.5-flash",
      providerId: "gemini",
    });
  });

  it("asks for a preferred model when a requested provider has none configured", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(withMode("hybrid")),
      profileId: "profile-1",
      requestedProvider: "gemini",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/preferred model/i);
    }
  });

  it("uses local-first routing in hybrid when no provider is requested", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(
        withMode("hybrid", [
          {
            providerId: "gemini",
            preferredModel: "gemini-2.5-flash",
            executionMode: "hybrid",
          },
        ]),
      ),
      profileId: "profile-1",
    });

    expect(result).toEqual({
      ok: true,
      executionMode: "hybrid",
      providerName: "local",
    });
  });

  it("auto-selects the first configured cloud provider and model under cloud-only mode", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(
        withMode("cloud-only", [
          { providerId: "gemini", preferredModel: null, executionMode: "cloud-only" },
          { providerId: "local", preferredModel: "local-model", executionMode: "cloud-only" },
          { providerId: "groq", preferredModel: "llama-3.1-8b", executionMode: "cloud-only" },
        ]),
      ),
      profileId: "profile-1",
    });

    expect(result).toEqual({
      ok: true,
      executionMode: "cloud-only",
      providerName: "cloud:groq",
      model: "llama-3.1-8b",
      providerId: "groq",
    });
  });

  it("refuses cloud-only mode when no cloud provider has a preferred model", () => {
    const result = resolveAIExecutionPreference({
      repository: makeRepository(withMode("cloud-only")),
      profileId: "profile-1",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/cloud-only/i);
    }
  });
});
