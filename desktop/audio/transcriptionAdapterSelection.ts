// ============================================================================
// FILE: desktop/audio/transcriptionAdapterSelection.ts
//
// PURPOSE:
// Resolve a REAL transcription adapter from the user's explicit configuration.
//
// ORDER (local-first):
//   1. If execution mode allows local execution and an installed Whisper
//      model exists in the local ModelManager, use local Whisper.
//   2. Otherwise, if execution mode allows cloud execution and a configured
//      (BYOK / environment) OpenAI-compatible speech-to-text provider exists,
//      use cloud Whisper. Cloud adapters require explicit consent at start.
//   3. Otherwise return undefined so the caller reports transcription as
//      unavailable instead of fabricating a provider.
//
// SECURITY:
// - Never selects cloud when execution mode is local-only.
// - Never selects a cloud provider without a resolvable credential.
// - Never downloads or installs a model.
// - Cloud audio is only transmitted after the adapter's consent gate passes.
// ============================================================================

import type { CloudCredentialResolver } from "../../core/cloud/CloudCredential";
import type { CloudProviderRegistry } from "../../core/cloud/CloudProviderRegistry";
import type { ModelManager } from "../../core/models/ModelManager";

import {
  createRealCloudWhisperAdapter,
  createRealLocalWhisperAdapter,
  type TranscriptionAdapter,
} from "../../core/audio/TranscriptionAdapter";

import type { ProviderSettingsRepository } from "../../database/repositories/providerSettingsRepository";
import { EXECUTION_MODE_PROVIDER_ID } from "../../database/schema/providerSettings";

/**
 * Whisper models in preferred order (faster, smaller models first for
 * real-time chunked transcription; larger installed models remain eligible).
 */
export const LOCAL_WHISPER_MODEL_PREFERENCE = [
  "whisper-cpp-base",
  "whisper-cpp-tiny",
  "whisper-cpp-small",
  "whisper-cpp-medium",
  "whisper-cpp-large-v3-turbo",
  "whisper-cpp-large-v3",
] as const;

/**
 * Providers whose speech-to-text API is OpenAI Whisper compatible
 * (`POST {baseUrl}/audio/transcriptions`).
 */
const OPENAI_COMPATIBLE_TRANSCRIPTION_PROVIDERS: ReadonlySet<string> = new Set([
  "groq",
]);

export interface SelectTranscriptionAdapterOptions {
  readonly profileId: string;
  readonly modelManager?: ModelManager | null;
  readonly credentialResolver: CloudCredentialResolver;
  readonly providerSettingsRepository: ProviderSettingsRepository;
  readonly cloudRegistry: CloudProviderRegistry;
}

export async function selectTranscriptionAdapter(
  options: SelectTranscriptionAdapterOptions,
): Promise<TranscriptionAdapter | undefined> {
  if (!options.profileId) {
    return undefined;
  }

  const executionMode =
    options.providerSettingsRepository.get(
      options.profileId,
      EXECUTION_MODE_PROVIDER_ID,
    )?.executionMode ?? "local-only";

  // ------------------------------------------------------------------------
  // 1. Local Whisper (installed models only; never downloads)
  // ------------------------------------------------------------------------
  if (executionMode !== "cloud-only" && options.modelManager) {
    const installedIds = new Set(
      options.modelManager
        .listInstalled()
        .map((installed) => installed.modelId),
    );
    const modelId = LOCAL_WHISPER_MODEL_PREFERENCE.find((id) =>
      installedIds.has(id),
    );
    if (modelId) {
      return createRealLocalWhisperAdapter({
        modelManager: options.modelManager,
        modelId,
      });
    }
  }

  // ------------------------------------------------------------------------
  // 2. Explicitly configured cloud transcription provider
  // ------------------------------------------------------------------------
  if (executionMode === "local-only") {
    return undefined;
  }

  let providers: ReturnType<CloudProviderRegistry["findByCapability"]>;
  try {
    providers = options.cloudRegistry.findByCapability("speech_to_text");
  } catch {
    return undefined;
  }

  for (const provider of providers) {
    if (!OPENAI_COMPATIBLE_TRANSCRIPTION_PROVIDERS.has(provider.id)) {
      continue;
    }
    const credential = provider.config.credential;
    if (!credential) continue;

    let apiKey: string | undefined;
    try {
      apiKey = await options.credentialResolver.resolve(credential);
    } catch {
      apiKey = undefined;
    }
    if (!apiKey) continue;

    const baseUrl = provider.config.baseUrl.replace(/\/+$/, "");
    if (!/^https:\/\//.test(baseUrl)) {
      continue;
    }
    const model =
      provider.config.defaultModels?.speech_to_text ??
      provider.models.find((m) => m.tasks.includes("speech_to_text"))?.modelId ??
      "whisper-large-v3";

    return createRealCloudWhisperAdapter({
      endpoint: `${baseUrl}/audio/transcriptions`,
      apiKey,
      model,
      providerName: `cloud:${provider.id}`,
      timeoutMs: provider.config.timeoutMs,
    });
  }

  return undefined;
}
