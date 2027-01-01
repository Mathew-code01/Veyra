// ============================================================================
// FILE: desktop/ipc/providers.ipc.ts
//
// PURPOSE:
// Backend handlers for the Veyra AI provider settings (BYOK) UI.
//
// MAIN PROCESS ONLY.
//
// SECURITY:
// - No raw API key is ever returned through IPC.
// - `providers:verify-credential` performs a provider health check only;
//   it never issues a generation/inference request.
// - All profile scope comes from the trusted active-profile resolver;
//   renderer-supplied profile IDs are never used for authorization.
// ============================================================================

import type { IpcMain, IpcMainInvokeEvent } from "electron";

import type { AIManager } from "../../core/ai/AIManager";

import type { CloudProvider } from "../../core/cloud/CloudProvider";
import type { DiscoveredCloudModel } from "../../core/cloud/CloudModel";

import type { CloudExecutionPolicy } from "../../core/cloud/CloudExecutionPolicy";

import type { CloudProviderRegistry } from "../../core/cloud/CloudProviderRegistry";

import type { SecureCredentialStore } from "../../core/security/SecureCredentialStore";

import type { ActiveProfileResolver } from "../main/activeProfile";
import { ProviderOperationTracker } from "../main/providerOperationTracker";

import { ProviderSettingsRepository } from "../../database/repositories/providerSettingsRepository";

import type { AiExecutionMode } from "../../database/schema/providerSettings";

import { IPC_CHANNELS } from "../../shared/constants/events";

import type { Result } from "../../shared/types/common";

// ============================================================================
// TYPES
// ============================================================================

export interface ModelInfo {
  readonly modelId: string;

  readonly displayName: string;

  readonly classification:
    | "FREE_CONFIRMED"
    | "FREE_QUOTA_LIMITED"
    | "PAID"
    | "UNKNOWN"
    | "DISABLED";

  readonly capabilities: Record<string, boolean>;

  readonly contextWindow?: number;

  readonly maxOutputTokens?: number;

  readonly lifecycle?: "active" | "deprecated" | "retired";

  readonly retirementDate?: string;

  readonly limitations?: readonly string[];

  readonly accountAvailability: "available" | "not_available" | "unknown";

  readonly selectable: boolean;
}

export interface ProviderStatus {
  readonly providerId: string;

  readonly name: string;

  readonly configured: boolean;

  readonly maskedKey?: string;

  readonly capabilities: Record<string, boolean>;

  readonly models: readonly ModelInfo[];

  readonly preferredModel: string | null;

  readonly executionMode: AiExecutionMode;
}

export interface ProvidersGetStatusResult {
  readonly executionMode: AiExecutionMode;

  readonly providers: readonly ProviderStatus[];
}

export interface ProvidersSaveCredentialRequest {
  readonly providerId: string;

  readonly secret: string;
}

export interface ProvidersSaveCredentialResult {
  readonly providerId: string;

  readonly configured: boolean;

  readonly validated: boolean;
}

export interface ProvidersDeleteCredentialResult {
  readonly providerId: string;

  readonly deleted: boolean;
}

export interface ProvidersVerifyCredentialRequest {
  readonly providerId: string;
}

export interface ProvidersVerifyCredentialResult {
  readonly providerId: string;

  readonly verified: boolean;

  readonly status: "healthy" | "degraded" | "unavailable";

  readonly error?: string;

  readonly latencyMs?: number;
}

export interface ProvidersListModelsRequest {
  readonly providerId: string;

  readonly refresh?: boolean;
}

export interface ProvidersListModelsResult {
  readonly providerId: string;

  readonly models: readonly ModelInfo[];

  readonly source: "discovered" | "curated_fallback";

  readonly fetchedAt?: number;

  readonly warning?: string;
}

export interface ProvidersSetPreferredModelRequest {
  readonly providerId: string;

  readonly modelId: string;
}

export interface ProvidersSetExecutionModeRequest {
  readonly mode: AiExecutionMode;
}

export interface RegisterProvidersIpcOptions {
  readonly credentialStore: SecureCredentialStore;

  readonly settingsRepository: ProviderSettingsRepository;

  readonly cloudRegistry: CloudProviderRegistry;

  readonly cloudExecutionPolicy: CloudExecutionPolicy;

  readonly aiManager: AIManager;

  readonly activeProfileResolver: ActiveProfileResolver;

  readonly operationTracker?: ProviderOperationTracker;

  readonly ipcMain: IpcMain;
}

const APP_SETTINGS_PROVIDER_ID = "__execution_mode__";
const MODEL_CATALOG_TTL_MS = 5 * 60 * 1000;

function assertValidIpcSender(event: IpcMainInvokeEvent): void {
  if (event.sender.isDestroyed()) {
    throw new Error("Veyra IPC request rejected: sender is no longer available.");
  }
}

function requestObject(value: unknown): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {};
  }

  return value as Record<string, unknown>;
}

function assertExecutionMode(value: unknown): AiExecutionMode {
  if (
    value === "local-only" ||

    value === "cloud-only" ||

    value === "hybrid"
  ) {
    return value;
  }

  throw new Error(
    `Invalid execution mode: ${String(value)}.`,
  );
}

function safeProviderHealthMessage(status: string, providerError?: string): string {
  // Provider error bodies are not trusted: some providers echo request data or
  // diagnostic headers. Keep renderer-visible failures generic and actionable.
  switch (status) {
    case "healthy": return "Provider authentication succeeded.";
    case "degraded":
      return "The provider could not fully validate this key. Check the selected provider, key, and account access.";
    default: {
      const message = providerError?.toLowerCase() ?? "";
      if (/401|unauthori[sz]ed|invalid.{0,20}(api )?key|authentication/.test(message)) {
        return "Authentication failed. Check that this is a key for the selected provider and that it has not expired or been revoked.";
      }
      if (/403|forbidden|permission|access denied/.test(message)) {
        return "The key was recognized, but this account or key lacks permission for the API. Check provider access settings.";
      }
      if (/429|rate.?limit|too many requests/.test(message)) {
        return "The provider is rate-limiting this account. Wait briefly and try again.";
      }
      if (/402|billing|quota|payment/.test(message)) {
        return "The provider reports a billing or quota restriction. Check the API account's billing and usage limits.";
      }
      if (/timeout|network|fetch failed|connection/.test(message)) {
        return "The provider could not be reached. Check connectivity and try again.";
      }
      return "Provider verification failed. Check the key and account access, then try again.";
    }
  }

}

function detectObviousProviderKeyMismatch(
  providerId: string,
  secret: string,
): string | undefined {
  const normalized = secret.trim();
  const likelyProvider = normalized.startsWith("sk-ant-")
    ? "anthropic"
    : normalized.startsWith("sk-proj-")
      ? "openai"
      : normalized.startsWith("AIza")
        ? "gemini"
        : undefined;
  if (!likelyProvider || likelyProvider === providerId) return undefined;
  const providerNames: Readonly<Record<string, string>> = {
    anthropic: "Anthropic",
    openai: "OpenAI",
    gemini: "Google Gemini",
  };
  return `This key format looks like ${providerNames[likelyProvider]} rather than the selected provider. Choose ${providerNames[likelyProvider]} or enter a key for the selected provider. VEYRA will still verify keys with the provider API; formats alone do not prove a key is valid.`;
}

// ============================================================================
// REGISTRATION
// ============================================================================

export function registerProvidersIpc(
  options: RegisterProvidersIpcOptions,
): () => void {
  const credentialStore = options.credentialStore;

  const settingsRepository = options.settingsRepository;

  const cloudRegistry = options.cloudRegistry;

  const cloudExecutionPolicy = options.cloudExecutionPolicy;

  const aiManager = options.aiManager;

  const activeProfileResolver = options.activeProfileResolver;

  const ipcMain = options.ipcMain;
  const operationTracker =
    options.operationTracker ?? new ProviderOperationTracker();
  const modelCatalogCache = new Map<string, {
    readonly expiresAt: number;
    readonly fetchedAt: number;
    readonly models: readonly DiscoveredCloudModel[];
  }>();

  const catalogCacheKey = (profileId: string, providerId: string) =>
    `${profileId}:${providerId}`;

  const toModelInfo = (
    provider: CloudProvider,
    discovered?: readonly DiscoveredCloudModel[],
  ): ModelInfo[] => {
    const discoveredById = new Map(
      (discovered ?? []).map((model) => [model.modelId, model]),
    );
    const discoveredIds = discovered
      ? new Set(discovered.map((model) => model.modelId))
      : undefined;
    const knownIds = new Set((provider.models ?? []).map((model) => model.modelId));
    const known = (provider.models ?? []).map((model) => {
      const available = discoveredIds?.has(model.modelId);
      const discoveredModel = discoveredById.get(model.modelId);
      const capabilities = discoveredModel?.capabilities ?? model.capabilities;
      const lifecycle = discoveredModel?.lifecycle ?? model.lifecycle;
      return {
        modelId: model.modelId,
        displayName: model.displayName,
        classification: "UNKNOWN" as const,
        capabilities: {
          text: capabilities?.textGeneration ?? false,
          streaming: capabilities?.streaming ?? false,
          vision: capabilities?.vision ?? false,
          embeddings: capabilities?.embeddings ?? false,
          structuredOutput: capabilities?.structuredOutput ?? false,
          toolCalling: capabilities?.toolCalling ?? false,
        },
        contextWindow: discoveredModel?.contextWindow ?? model.contextWindow,
        maxOutputTokens: discoveredModel?.maxOutputTokens ?? model.maxOutputTokens,
        lifecycle,
        retirementDate: discoveredModel?.retirementDate,
        limitations: model.limitations,
        accountAvailability:
          available === undefined ? "unknown" as const : available ? "available" as const : "not_available" as const,
        selectable:
          available === true &&
          capabilities?.textGeneration === true &&
          lifecycle !== "retired",
      };
    });
    const discoveredOnly = (discovered ?? [])
      .filter((model) => !knownIds.has(model.modelId))
      .map((model) => ({
        modelId: model.modelId,
        displayName: model.displayName,
        classification: "UNKNOWN" as const,
        capabilities: {
          text: model.capabilities?.textGeneration ?? false,
          streaming: model.capabilities?.streaming ?? false,
          vision: model.capabilities?.vision ?? false,
          embeddings: model.capabilities?.embeddings ?? false,
          structuredOutput: model.capabilities?.structuredOutput ?? false,
          toolCalling: model.capabilities?.toolCalling ?? false,
        },
        contextWindow: model.contextWindow,
        maxOutputTokens: model.maxOutputTokens,
        lifecycle: model.lifecycle,
        retirementDate: model.retirementDate,
        limitations: undefined,
        accountAvailability: "available" as const,
        selectable:
          model.capabilities?.textGeneration === true &&
          model.lifecycle !== "retired",
      }));
    return [...known, ...discoveredOnly];
  };

  // ------------------------------------------------------------------
  // PROVIDERS_GET_STATUS
  // ------------------------------------------------------------------
  const getStatusHandler = async (
    event: IpcMainInvokeEvent,
    _request?: unknown,
  ): Promise<{
    readonly success: boolean;

    readonly data?: ProvidersGetStatusResult;

    readonly error?: Error;
  }> => {
    assertValidIpcSender(event);

    const profileId = activeProfileResolver.getActiveProfile();

    if (!profileId) {
      return {
        success: false,

        error: new Error("No active profile."),
      };
    }

    const modeSetting = settingsRepository.get(
      profileId,

      APP_SETTINGS_PROVIDER_ID,
    );

    const executionMode: AiExecutionMode = modeSetting?.executionMode ?? "local-only";

    const providers: ProviderStatus[] = [];

    for (const provider of cloudRegistry.list()) {
      const status = credentialStore.getCredentialStatus(
        profileId,

        provider.id,
      );

      const modelSetting = settingsRepository.get(
        profileId,

        provider.id,
      );

      const catalog = modelCatalogCache.get(catalogCacheKey(profileId, provider.id));
      const models = toModelInfo(
        provider,
        catalog && catalog.expiresAt > Date.now() ? catalog.models : undefined,
      );

      providers.push({
        providerId: provider.id,

        name: provider.name,

        configured: status.configured,

        maskedKey: status.maskedKey,

        capabilities: {
          text: provider.capabilities?.textGeneration ?? false,

          streaming: provider.capabilities?.streaming ?? false,

          vision: provider.capabilities?.vision ?? false,

          embeddings: provider.capabilities?.embeddings ?? false,

        },

        models,

        preferredModel: modelSetting?.preferredModel ?? null,

        executionMode,
      });
    }

    return {
      success: true,

      data: {
        executionMode,

        providers: Object.freeze(providers),
      },
    };
  };

  // ------------------------------------------------------------------
  // PROVIDERS_SAVE_CREDENTIAL
  // ------------------------------------------------------------------
  const saveCredentialHandler = async (
    event: IpcMainInvokeEvent,

    request?: unknown,
  ): Promise<{
    readonly success: boolean;

    readonly data?: ProvidersSaveCredentialResult;

    readonly error?: Error;
  }> => {
    assertValidIpcSender(event);

    const payload = requestObject(request) as unknown as ProvidersSaveCredentialRequest;

    const profileId = activeProfileResolver.getActiveProfile();

    if (!profileId) {
      return {
        success: false,

        error: new Error("No active profile."),
      };
    }

    if (!payload.providerId?.trim()) {
      return {
        success: false,

        error: new Error("A provider id is required."),
      };
    }

    if (!payload.secret || !payload.secret.trim()) {
      return {
        success: false,

        error: new Error("A secret is required."),
      };
    }

    const providerId = payload.providerId.trim();
    const provider = cloudRegistry.tryGet(providerId);
    if (!provider) {
      return { success: false, error: new Error("Unsupported provider.") };
    }
    if (!provider.discoverModelsWithCredential) {
      return {
        success: false,
        error: new Error("This provider cannot validate a replacement key safely."),
      };
    }

    if (payload.secret.length > 4096 || /[\r\n\0]/.test(payload.secret)) {
      return { success: false, error: new Error("The provider key has an invalid format.") };
    }
    const mismatchMessage = detectObviousProviderKeyMismatch(
      providerId,
      payload.secret,
    );
    if (mismatchMessage) {
      return { success: false, error: new Error(mismatchMessage) };
    }

    const operation = operationTracker.begin(profileId, providerId);
    if (!operation) {
      return {
        success: false,
        error: new Error(
          "VEYRA is already checking this provider or preparing to close. Wait for it to finish, then try again.",
        ),
      };
    }

    try {
      let discoveredModels: readonly DiscoveredCloudModel[] | undefined;
      try {
        discoveredModels = await provider.discoverModelsWithCredential(
          payload.secret.trim(),
          operation.signal,
        );
      } catch (error) {
        if (operation.signal.aborted) {
          return {
            success: false,
            error: new Error(
              "Credential verification was cancelled. The previously saved credential was left unchanged.",
            ),
          };
        }
        const providerMessage =
          error instanceof Error ? error.message : undefined;
        return {
          success: false,
          error: new Error(
            safeProviderHealthMessage("unavailable", providerMessage),
          ),
        };
      }

      if (operation.signal.aborted) {
        return {
          success: false,
          error: new Error(
            "Credential verification was cancelled. The previously saved credential was left unchanged.",
          ),
        };
      }

      operation.markStoring();
      try {
        await credentialStore.storeCredential(
          profileId,
          providerId,
          payload.secret.trim(),
        );
        modelCatalogCache.delete(catalogCacheKey(profileId, providerId));
        if (discoveredModels) {
          provider.acceptDiscoveredModels?.(discoveredModels);
          const fetchedAt = Date.now();
          modelCatalogCache.set(catalogCacheKey(profileId, providerId), {
            expiresAt: fetchedAt + MODEL_CATALOG_TTL_MS,
            fetchedAt,
            models: discoveredModels,
          });
        }

        return {
          success: true,
          data: {
            providerId,
            configured: true,
            validated: discoveredModels !== undefined,
          },
        };
      } catch (error) {
        return {
          success: false,
          error:
            error instanceof Error
              ? error
              : new Error("Failed to store credential."),
        };
      }
    } finally {
      operation.finish();
    }
  };

  // ------------------------------------------------------------------
  // PROVIDERS_DELETE_CREDENTIAL
  // ------------------------------------------------------------------
  const deleteCredentialHandler = async (
    event: IpcMainInvokeEvent,

    request?: unknown,
  ): Promise<{
    readonly success: boolean;

    readonly data?: ProvidersDeleteCredentialResult;

    readonly error?: Error;
  }> => {
    assertValidIpcSender(event);

    const payload = requestObject(request) as { readonly providerId?: string };

    const profileId = activeProfileResolver.getActiveProfile();

    if (!profileId) {
      return {
        success: false,

        error: new Error("No active profile."),
      };
    }

    if (!payload.providerId?.trim()) {
      return {
        success: false,

        error: new Error("A provider id is required."),
      };
    }

    if (!cloudRegistry.has(payload.providerId.trim())) {
      return { success: false, error: new Error("Unsupported provider.") };
    }

    const deleted = credentialStore.deleteCredential(
      profileId,

      payload.providerId.trim(),
    );
    cloudRegistry.tryGet(payload.providerId.trim())?.acceptDiscoveredModels?.([]);
    modelCatalogCache.delete(catalogCacheKey(profileId, payload.providerId.trim()));

    return {
      success: true,

      data: {
        providerId: payload.providerId.trim(),

        deleted,
      },
    };
  };

  // ------------------------------------------------------------------
  // PROVIDERS_VERIFY_CREDENTIAL
  //
  // Health check only. No generation/inference request is issued, so no
  // inference quota is consumed and no paid call is made.
  // ------------------------------------------------------------------
  const verifyCredentialHandler = async (
    event: IpcMainInvokeEvent,

    request?: unknown,
  ): Promise<{
    readonly success: boolean;

    readonly data?: ProvidersVerifyCredentialResult;

    readonly error?: Error;
  }> => {
    assertValidIpcSender(event);

    const payload = requestObject(request) as unknown as ProvidersVerifyCredentialRequest;

    const profileId = activeProfileResolver.getActiveProfile();

    if (!profileId) {
      return {
        success: false,

        error: new Error("No active profile."),
      };
    }

    if (!payload.providerId?.trim()) {
      return {
        success: false,

        error: new Error("A provider id is required."),
      };
    }

    const providerId = payload.providerId.trim();

    const configured = credentialStore.getCredentialStatus(
      profileId,

      providerId,
    ).configured;

    if (!configured) {
      return {
        success: true,

        data: {
          providerId,

          verified: false,

          status: "unavailable",

          error: "No credential is stored for this provider.",
        },
      };
    }

    const provider = cloudRegistry.tryGet(providerId);

    if (!provider) {
      return {
        success: false,

        error: new Error(`Provider "${providerId}" is not registered.`),
      };
    }

    const operation = operationTracker.begin(profileId, providerId);
    if (!operation) {
      return {
        success: false,
        error: new Error(
          "VEYRA is already checking this provider or preparing to close. Wait for it to finish, then try again.",
        ),
      };
    }

    const startedAt = Date.now();
    try {
      const health = await provider.healthCheck(operation.signal);
      if (operation.signal.aborted) {
        return {
          success: true,
          data: {
            providerId,
            verified: false,
            status: "unavailable",
            error: "Verification was cancelled before VEYRA could confirm the connection.",
            latencyMs: Date.now() - startedAt,
          },
        };
      }

      return {
        success: true,
        data: {
          providerId,
          verified: health.status === "healthy",
          status:
            health.status === "healthy"
              ? "healthy"
              : health.status === "degraded"
                ? "degraded"
                : "unavailable",
          latencyMs: health.latencyMs,
          error: safeProviderHealthMessage(health.status, health.error),
        },
      };
    } catch (error) {
      return {
        success: true,
        data: {
          providerId,
          verified: false,
          status: "unavailable",
          error: operation.signal.aborted
            ? "Verification was cancelled before VEYRA could confirm the connection."
            : "Provider verification failed. Check connectivity and try again.",
          latencyMs: Date.now() - startedAt,
        },
      };
    } finally {
      operation.finish();
    }
  };

  // ------------------------------------------------------------------
  // PROVIDERS_LIST_MODELS
  // ------------------------------------------------------------------
  const listModelsHandler = async (
    event: IpcMainInvokeEvent,

    request?: unknown,
  ): Promise<{
    readonly success: boolean;

    readonly data?: ProvidersListModelsResult;

    readonly error?: Error;
  }> => {
    assertValidIpcSender(event);

    const payload = requestObject(request) as unknown as ProvidersListModelsRequest;

    if (!payload.providerId?.trim()) {
      return {
        success: false,

        error: new Error("A provider id is required."),
      };
    }

    const providerId = payload.providerId.trim();

    const provider = cloudRegistry.tryGet(providerId);

    if (!provider) {
      return {
        success: false,

        error: new Error(`Provider "${providerId}" is not registered.`),
      };
    }

    const profileId = activeProfileResolver.getActiveProfile();
    const cached = profileId
      ? modelCatalogCache.get(catalogCacheKey(profileId, providerId))
      : undefined;
    if (!payload.refresh && cached && cached.expiresAt > Date.now()) {
      return {
        success: true,
        data: {
          providerId,
          models: Object.freeze(toModelInfo(provider, cached.models)),
          source: "discovered",
          fetchedAt: cached.fetchedAt,
        },
      };
    }

    if (!profileId || !credentialStore.getCredentialStatus(profileId, providerId).configured) {
      return {
        success: true,
        data: {
          providerId,
          models: Object.freeze(toModelInfo(provider)),
          source: "curated_fallback",
          warning: "Add and verify this provider's key to discover models available to the account.",
        },
      };
    }

    if (!provider.discoverModels) {
      return {
        success: true,
        data: {
          providerId,
          models: Object.freeze(toModelInfo(provider)),
          source: "curated_fallback",
          warning: "This provider does not expose model discovery; its curated catalogue is shown.",
        },
      };
    }

    try {
      const discovered = await provider.discoverModels();
      const fetchedAt = Date.now();
      modelCatalogCache.set(catalogCacheKey(profileId, providerId), {
        expiresAt: fetchedAt + MODEL_CATALOG_TTL_MS,
        fetchedAt,
        models: discovered,
      });
      return {
        success: true,
        data: {
          providerId,
          models: Object.freeze(toModelInfo(provider, discovered)),
          source: "discovered",
          fetchedAt,
        },
      };
    } catch {
      return {
        success: true,
        data: {
          providerId,
          models: Object.freeze(toModelInfo(provider)),
          source: "curated_fallback",
          warning: "Model discovery failed. The curated catalogue is shown; account availability is unknown.",
        },
      };
    }
  };

  // ------------------------------------------------------------------
  // PROVIDERS_SET_PREFERRED_MODEL
  // ------------------------------------------------------------------
  const setPreferredModelHandler = async (
    event: IpcMainInvokeEvent,

    request?: unknown,
  ): Promise<{
    readonly success: boolean;

    readonly error?: Error;
  }> => {
    assertValidIpcSender(event);

    const payload = requestObject(request) as unknown as ProvidersSetPreferredModelRequest;

    const profileId = activeProfileResolver.getActiveProfile();

    if (!profileId) {
      return {
        success: false,

        error: new Error("No active profile."),
      };
    }

    if (!payload.providerId?.trim()) {
      return {
        success: false,

        error: new Error("A provider id is required."),
      };
    }

    if (!payload.modelId?.trim()) {
      return {
        success: false,

        error: new Error("A model id is required."),
      };
    }

    const provider = cloudRegistry.tryGet(payload.providerId.trim());
    if (!provider) {
      return { success: false, error: new Error("Unsupported provider.") };
    }
    const activeProfileId = activeProfileResolver.getActiveProfile();
    const cached = activeProfileId
      ? modelCatalogCache.get(catalogCacheKey(activeProfileId, payload.providerId.trim()))
      : undefined;
    if (!cached || cached.expiresAt <= Date.now()) {
      return { success: false, error: new Error("Refresh this provider's model list before saving a selection.") };
    }
    if (
      !(provider.models ?? []).some((model) => model.modelId === payload.modelId.trim()) ||
      !cached.models.some((model) => model.modelId === payload.modelId.trim())
    ) {
      return { success: false, error: new Error("This model is not currently available and supported by the selected provider.") };
    }

    const existing = settingsRepository.get(
      profileId,

      payload.providerId.trim(),
    );

    settingsRepository.save({
      id: `setting-${profileId}-${payload.providerId.trim()}`,

      profileId,

      providerId: payload.providerId.trim(),

      preferredModel: payload.modelId.trim(),

      executionMode: existing?.executionMode ?? "local-only",
    });

    return { success: true };
  };

  // ------------------------------------------------------------------
  // PROVIDERS_SET_EXECUTION_MODE
  // ------------------------------------------------------------------
  const setExecutionModeHandler = async (
    event: IpcMainInvokeEvent,

    request?: unknown,
  ): Promise<{
    readonly success: boolean;

    readonly error?: Error;
  }> => {
    assertValidIpcSender(event);

    const payload = requestObject(request) as unknown as ProvidersSetExecutionModeRequest;

    const profileId = activeProfileResolver.getActiveProfile();

    if (!profileId) {
      return {
        success: false,

        error: new Error("No active profile."),
      };
    }

    const mode = assertExecutionMode(payload.mode);

    const existing = settingsRepository.get(
      profileId,

      APP_SETTINGS_PROVIDER_ID,
    );

    settingsRepository.save({
      id: `setting-${profileId}-${APP_SETTINGS_PROVIDER_ID}`,

      profileId,

      providerId: APP_SETTINGS_PROVIDER_ID,

      preferredModel: null,

      executionMode: mode,
    });

    return { success: true };
  };

  // ------------------------------------------------------------------
  // HANDLER REGISTRATION
  // ------------------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.PROVIDERS_GET_STATUS, getStatusHandler);

  ipcMain.handle(IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL, saveCredentialHandler);

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_DELETE_CREDENTIAL,

    deleteCredentialHandler,
  );

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL,

    verifyCredentialHandler,
  );

  ipcMain.handle(IPC_CHANNELS.PROVIDERS_LIST_MODELS, listModelsHandler);

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_SET_PREFERRED_MODEL,

    setPreferredModelHandler,
  );

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_SET_EXECUTION_MODE,

    setExecutionModeHandler,
  );

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.PROVIDERS_GET_STATUS);

    ipcMain.removeHandler(IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL);

    ipcMain.removeHandler(IPC_CHANNELS.PROVIDERS_DELETE_CREDENTIAL);

    ipcMain.removeHandler(IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL);

    ipcMain.removeHandler(IPC_CHANNELS.PROVIDERS_LIST_MODELS);

    ipcMain.removeHandler(IPC_CHANNELS.PROVIDERS_SET_PREFERRED_MODEL);

    ipcMain.removeHandler(IPC_CHANNELS.PROVIDERS_SET_EXECUTION_MODE);
  };
}
