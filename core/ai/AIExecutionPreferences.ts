// ============================================================================
// FILE: core/ai/AIExecutionPreferences.ts
//
// PURPOSE:
// Resolve the profile's execution mode and preferred cloud model into the
// explicit provider name and model used by interview AI generation.
//
// IMPORTANT:
// - This module selects credentials/routing only. CloudExecutionPolicy remains
//   the authority that authorizes external processing and spend.
// - Defaults fail closed to local-only.
// ============================================================================

import type { ProviderSettingsRepository } from "../../database/repositories/providerSettingsRepository";
import {
  EXECUTION_MODE_PROVIDER_ID,
  type AiExecutionMode,
} from "../../database/schema/providerSettings";

export type AIExecutionPreference =
  | {
      readonly ok: true;
      readonly executionMode: AiExecutionMode;
      readonly providerName: string;
      readonly model?: string;
      readonly providerId?: string;
    }
  | {
      readonly ok: false;
      readonly executionMode: AiExecutionMode;
      readonly reason: string;
    };

export const LOCAL_AI_PROVIDER_NAME = "local";
export const CLOUD_AI_PROVIDER_PREFIX = "cloud:";

function cloudProviderName(providerId: string): string {
  return `${CLOUD_AI_PROVIDER_PREFIX}${providerId}`;
}

function normalizeRequestedProvider(
  requested: string | undefined,
): string | undefined {
  const trimmed = requested?.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeProviderId(requested: string): string {
  return requested.startsWith(CLOUD_AI_PROVIDER_PREFIX)
    ? requested.slice(CLOUD_AI_PROVIDER_PREFIX.length)
    : requested;
}

function preferredModelFor(
  repository: ProviderSettingsRepository | undefined,
  profileId: string,
  providerId: string,
): string | undefined {
  if (!repository) return undefined;
  const model = repository.get(profileId, providerId)?.preferredModel?.trim();
  return model ? model : undefined;
}

function resolveCloudSelection(
  repository: ProviderSettingsRepository | undefined,
  profileId: string,
  providerId: string,
): { readonly providerName: string; readonly model: string; readonly providerId: string } | undefined {
  const normalizedProviderId = normalizeProviderId(providerId).trim();
  if (!normalizedProviderId || normalizedProviderId === LOCAL_AI_PROVIDER_NAME) {
    return undefined;
  }
  const model = preferredModelFor(repository, profileId, normalizedProviderId);
  if (!model) return undefined;
  return {
    providerName: cloudProviderName(normalizedProviderId),
    model,
    providerId: normalizedProviderId,
  };
}

function firstConfiguredCloudSelection(
  repository: ProviderSettingsRepository | undefined,
  profileId: string,
): { readonly providerName: string; readonly model: string; readonly providerId: string } | undefined {
  if (!repository) return undefined;
  const rows = repository.listByProfile(profileId);
  for (const row of rows) {
    if (!row.providerId || row.providerId === EXECUTION_MODE_PROVIDER_ID) continue;
    if (row.providerId === LOCAL_AI_PROVIDER_NAME) continue;
    const model = row.preferredModel?.trim();
    if (!model) continue;
    return {
      providerName: cloudProviderName(row.providerId),
      model,
      providerId: row.providerId,
    };
  }
  return undefined;
}

export function resolveAIExecutionPreference(input: {
  readonly repository?: ProviderSettingsRepository;
  readonly profileId: string;
  readonly requestedProvider?: string;
}): AIExecutionPreference {
  const { repository, profileId } = input;
  const modeRow = repository?.get(profileId, EXECUTION_MODE_PROVIDER_ID);
  const executionMode: AiExecutionMode = modeRow?.executionMode ?? "local-only";
  const requested = normalizeRequestedProvider(input.requestedProvider);

  if (requested === LOCAL_AI_PROVIDER_NAME) {
    if (executionMode === "cloud-only") {
      return {
        ok: false,
        executionMode,
        reason: "Local execution denied: AI execution mode is cloud-only; local execution is disabled.",
      };
    }
    return {
      ok: true,
      executionMode,
      providerName: LOCAL_AI_PROVIDER_NAME,
    };
  }

  if (requested) {
    if (executionMode === "local-only") {
      return {
        ok: false,
        executionMode,
        reason: "Cloud execution denied: AI execution mode is local-only; cloud providers are disabled.",
      };
    }
    const selection = resolveCloudSelection(repository, profileId, requested);
    if (!selection) {
      const providerId = normalizeProviderId(requested);
      return {
        ok: false,
        executionMode,
        reason: `No preferred model is configured for cloud provider "${providerId}". Select a model in Settings before using cloud AI.`,
      };
    }
    return { ok: true, executionMode, ...selection };
  }

  if (executionMode === "local-only") {
    return {
      ok: true,
      executionMode,
      providerName: LOCAL_AI_PROVIDER_NAME,
    };
  }

  if (executionMode === "cloud-only") {
    const selection = firstConfiguredCloudSelection(repository, profileId);
    if (!selection) {
      return {
        ok: false,
        executionMode,
        reason: "AI execution mode is cloud-only, but no cloud provider and preferred model are configured. Configure one in Settings.",
      };
    }
    return { ok: true, executionMode, ...selection };
  }

  // Hybrid is local-first when the caller does not explicitly request a cloud
  // provider; an explicit cloud request uses that provider's preferred model.
  return {
    ok: true,
    executionMode,
    providerName: LOCAL_AI_PROVIDER_NAME,
  };
}
