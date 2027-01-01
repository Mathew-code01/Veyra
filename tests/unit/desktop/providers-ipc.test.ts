import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { registerProvidersIpc } from "../../../desktop/ipc/providers.ipc";

import type { IpcMain } from "electron";

import type { SecureCredentialStore } from "../../../core/security/SecureCredentialStore";

import { ProviderSettingsRepository } from "../../../database/repositories/providerSettingsRepository";

import type { CloudProvider } from "../../../core/cloud/CloudProvider";

import { CloudProviderRegistry } from "../../../core/cloud/CloudProviderRegistry";

import type { CloudExecutionPolicy } from "../../../core/cloud/CloudExecutionPolicy";

import type { ActiveProfileResolver } from "../../../desktop/main/activeProfile";

import { ProviderOperationTracker } from "../../../desktop/main/providerOperationTracker";

import { IPC_CHANNELS } from "../../../shared/constants/events";

function makeSender(destroyed = false) {
  return {
    isDestroyed: () => destroyed,
  };
}

function makeIpcMain(): IpcMain {
  return {
    handle: vi.fn(),

    removeHandler: vi.fn(),
  } as unknown as IpcMain;
}

function handlerMap(ipcMain: IpcMain): Map<string, unknown> {
  const map = new Map<string, unknown>();

  const handle = ipcMain.handle as unknown as ReturnType<typeof vi.fn>;

  for (const call of handle.mock.calls) {
    map.set(call[0], call[1]);
  }

  return map;
}

function makeCredentialStore(): SecureCredentialStore & {
  getCredentialStatus: ReturnType<typeof vi.fn>;
  storeCredential: ReturnType<typeof vi.fn>;
  deleteCredential: ReturnType<typeof vi.fn>;
  getDecryptedCredential: ReturnType<typeof vi.fn>;
} {
  return {
    getCredentialStatus: vi.fn(() => ({
      configured: false,

      maskedKey: undefined,
    })),

    storeCredential: vi.fn(async () => undefined),

    deleteCredential: vi.fn(() => true),

    getDecryptedCredential: vi.fn(async () => undefined),
  } as unknown as SecureCredentialStore & {
    getCredentialStatus: ReturnType<typeof vi.fn>;
    storeCredential: ReturnType<typeof vi.fn>;
    deleteCredential: ReturnType<typeof vi.fn>;
    getDecryptedCredential: ReturnType<typeof vi.fn>;
  };
}

function makeSettingsRepository() {
  return {
    get: vi.fn(() => undefined),

    save: vi.fn(),
  } as unknown as ProviderSettingsRepository;
}

function makeProvider(
  id: string,

  name: string,

  models: Array<{
    readonly modelId: string;

    readonly displayName: string;

    readonly capabilities: Record<string, boolean>;
  }> = [],
): CloudProvider {
  return {
    id,

    name,

    capabilities: {
      text: true,

      streaming: true,

      vision: false,

      embeddings: false,

    },

    models: Object.freeze(models),

    healthCheck: vi.fn(async () => ({
      status: "healthy" as const,

      latencyMs: 42,

      error: undefined,
    })),

  } as unknown as CloudProvider;
}

function makeActiveProfileResolver(profileId: string | undefined): ActiveProfileResolver {
  return {
    getActiveProfile: vi.fn(() => profileId),

    hasActiveProfile: vi.fn(() => profileId !== undefined),
  };
}

describe("registerProvidersIpc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registers all provider settings handlers", () => {
    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore: makeCredentialStore(),

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: new CloudProviderRegistry(),

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    const handlers = handlerMap(ipcMain);

    expect(handlers.has(IPC_CHANNELS.PROVIDERS_GET_STATUS)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.PROVIDERS_DELETE_CREDENTIAL)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.PROVIDERS_LIST_MODELS)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.PROVIDERS_SET_PREFERRED_MODEL)).toBe(true);
    expect(handlers.has(IPC_CHANNELS.PROVIDERS_SET_EXECUTION_MODE)).toBe(true);
  });

  it("get-status returns provider status without raw secrets", async () => {
    const credentialStore = makeCredentialStore();

    credentialStore.getCredentialStatus.mockImplementation(
      (profileId: string, providerId: string) => ({
        configured: providerId === "gemini",

        maskedKey: providerId === "gemini" ? "****1234" : undefined,
      }),
    );

    const registry = new CloudProviderRegistry();

    registry.register(makeProvider("gemini", "Google Gemini", []));

    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore,

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: registry,

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_GET_STATUS,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler({ sender: makeSender() }, undefined);

    expect(result.success).toBe(true);

    if (result.success) {
      const providers = result.data.providers;

      expect(providers.length).toBe(1);

      const gemini = providers[0];

      expect(gemini.providerId).toBe("gemini");

      expect(gemini.configured).toBe(true);

      expect(gemini.maskedKey).toBe("****1234");

      // Raw secret must never be present.
      expect(gemini).not.toHaveProperty("secret");
      expect(JSON.stringify(gemini)).not.toContain("super-secret");
    }
  });

  it("get-status fails closed when no active profile", async () => {
    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore: makeCredentialStore(),

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: new CloudProviderRegistry(),

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver(undefined),

      ipcMain,
    });

    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_GET_STATUS,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler({ sender: makeSender() }, undefined);

    expect(result.success).toBe(false);
  });

  it("save-credential stores without returning the raw secret", async () => {
    const credentialStore = makeCredentialStore();
    const registry = new CloudProviderRegistry();
    const validateCandidate = vi.fn(async () => [
      { modelId: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash" },
    ]);
    const provider = {
      ...makeProvider("gemini", "Google Gemini"),
      discoverModelsWithCredential: validateCandidate,
    } as unknown as CloudProvider;
    registry.register(provider);

    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore,

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: registry,

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler(
      { sender: makeSender() },

      { providerId: "gemini", secret: "super-secret-key" },
    );

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.configured).toBe(true);
      expect(result.data.validated).toBe(true);
    }

    expect(validateCandidate).toHaveBeenCalledWith(
      "super-secret-key",
      expect.any(AbortSignal),
    );
    expect(validateCandidate.mock.invocationCallOrder[0]).toBeLessThan(
      credentialStore.storeCredential.mock.invocationCallOrder[0],
    );
    expect(credentialStore.storeCredential).toHaveBeenCalledWith(
      "profile-1",

      "gemini",

      "super-secret-key",
    );

    // The raw secret must not be in the response.
    expect(JSON.stringify(result)).not.toContain("super-secret-key");
  });

  it("rejects duplicate credential checks and stores only once", async () => {
    const credentialStore = makeCredentialStore();
    let resolveDiscovery: (
      models: readonly { modelId: string; displayName: string }[],
    ) => void = () => {};
    const validateCandidate = vi.fn(
      () =>
        new Promise<readonly { modelId: string; displayName: string }[]>(
          (resolve) => {
            resolveDiscovery = resolve;
          },
        ),
    );
    const provider = {
      ...makeProvider("gemini", "Google Gemini"),
      discoverModelsWithCredential: validateCandidate,
    } as unknown as CloudProvider;
    const registry = new CloudProviderRegistry();
    registry.register(provider);
    const ipcMain = makeIpcMain();
    const operationTracker = new ProviderOperationTracker();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: registry,
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      operationTracker,
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL,
    ) as (event: unknown, request: unknown) => Promise<any>;

    const firstRequest = handler(
      { sender: makeSender() },
      { providerId: "gemini", secret: "candidate-secret" },
    );
    const duplicateResult = await handler(
      { sender: makeSender() },
      { providerId: "gemini", secret: "another-candidate-secret" },
    );

    expect(duplicateResult.success).toBe(false);
    expect(validateCandidate).toHaveBeenCalledOnce();
    expect(credentialStore.storeCredential).not.toHaveBeenCalled();

    resolveDiscovery([
      { modelId: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash" },
    ]);
    const firstResult = await firstRequest;

    expect(firstResult.success).toBe(true);
    expect(credentialStore.storeCredential).toHaveBeenCalledOnce();
    expect(operationTracker.getStatus()).toEqual({
      activeCount: 0,
      cancellable: false,
    });
  });

  it("cancels replacement-key verification without storing the candidate", async () => {
    const credentialStore = makeCredentialStore();
    let capturedSignal: AbortSignal | undefined;
    const validateCandidate = vi.fn(
      (_secret: string, signal?: AbortSignal) =>
        new Promise<readonly { modelId: string; displayName: string }[]>(
          (_resolve, reject) => {
            capturedSignal = signal;
            signal?.addEventListener("abort", () => {
              reject(new Error("Request aborted"));
            });
          },
        ),
    );
    const provider = {
      ...makeProvider("gemini", "Google Gemini"),
      discoverModelsWithCredential: validateCandidate,
    } as unknown as CloudProvider;
    const registry = new CloudProviderRegistry();
    registry.register(provider);
    const ipcMain = makeIpcMain();
    const operationTracker = new ProviderOperationTracker();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: registry,
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      operationTracker,
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL,
    ) as (event: unknown, request: unknown) => Promise<any>;
    const resultPromise = handler(
      { sender: makeSender() },
      { providerId: "gemini", secret: "candidate-secret" },
    );

    await vi.waitFor(() => expect(capturedSignal).toBeDefined());
    expect(operationTracker.cancelValidations()).toBe(1);
    const result = await resultPromise;

    expect(capturedSignal?.aborted).toBe(true);
    expect(result.success).toBe(false);
    expect(result.error.message).toContain("cancelled");
    expect(JSON.stringify(result)).not.toContain("candidate-secret");
    expect(credentialStore.storeCredential).not.toHaveBeenCalled();
    expect(operationTracker.getStatus().activeCount).toBe(0);
  });

  it("does not replace a stored key when candidate-key authentication fails", async () => {
    const credentialStore = makeCredentialStore();
    const provider = {
      ...makeProvider("gemini", "Google Gemini"),
      discoverModelsWithCredential: vi.fn(async () => {
        throw new Error("401 invalid api key: candidate-secret");
      }),
    } as unknown as CloudProvider;
    const registry = new CloudProviderRegistry();
    registry.register(provider);
    const ipcMain = makeIpcMain();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: registry,
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL,
    ) as (event: unknown, request: unknown) => Promise<any>;
    const result = await handler(
      { sender: makeSender() },
      { providerId: "gemini", secret: "candidate-secret" },
    );

    expect(result.success).toBe(false);
    expect(result.error.message).toContain("Authentication failed");
    expect(JSON.stringify(result)).not.toContain("candidate-secret");
    expect(credentialStore.storeCredential).not.toHaveBeenCalled();
  });

  it("explains a clearly mismatched key format without storing or sending the key", async () => {
    const credentialStore = makeCredentialStore();
    const validateCandidate = vi.fn(async () => []);
    const provider = {
      ...makeProvider("gemini", "Google Gemini"),
      discoverModelsWithCredential: validateCandidate,
    } as unknown as CloudProvider;
    const registry = new CloudProviderRegistry();
    registry.register(provider);
    const ipcMain = makeIpcMain();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: registry,
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL,
    ) as (event: unknown, request: unknown) => Promise<any>;
    const result = await handler(
      { sender: makeSender() },
      { providerId: "gemini", secret: "sk-ant-api-clearly-not-the-key" },
    );

    expect(result.success).toBe(false);
    expect(result.error.message).toContain("looks like Anthropic");
    expect(JSON.stringify(result)).not.toContain("sk-ant-api-clearly-not-the-key");
    expect(validateCandidate).not.toHaveBeenCalled();
    expect(credentialStore.storeCredential).not.toHaveBeenCalled();
  });

  it("rejects credentials for providers without a registered adapter", async () => {
    const credentialStore = makeCredentialStore();
    const ipcMain = makeIpcMain();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: new CloudProviderRegistry(),
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL) as (event: unknown, request?: unknown) => Promise<unknown>;
    const result = await handler({ sender: makeSender() }, { providerId: "unknown", secret: "not-a-real-key" });
    expect(result.success).toBe(false);
    expect(credentialStore.storeCredential).not.toHaveBeenCalled();
  });

  it("save-credential fails closed when no active profile", async () => {
    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore: makeCredentialStore(),

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: new CloudProviderRegistry(),

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver(undefined),

      ipcMain,
    });

    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler(
      { sender: makeSender() },

      { providerId: "gemini", secret: "key" },
    );

    expect(result.success).toBe(false);
  });

  it("verify-credential performs a health check only (no inference)", async () => {
    const credentialStore = makeCredentialStore();

    credentialStore.getCredentialStatus.mockReturnValue({ configured: true });

    const provider = makeProvider("gemini", "Google Gemini");

    const registry = new CloudProviderRegistry();

    registry.register(provider);

    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore,

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: registry,

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler(
      { sender: makeSender() },

      { providerId: "gemini" },
    );

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.verified).toBe(true);
      expect(result.data.status).toBe("healthy");
    }

    expect(provider.healthCheck).toHaveBeenCalled();

    // No raw secret in response.
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("reports cancelled provider verification as unverified", async () => {
    const credentialStore = makeCredentialStore();
    credentialStore.getCredentialStatus.mockReturnValue({ configured: true });
    let capturedSignal: AbortSignal | undefined;
    const provider = {
      ...makeProvider("gemini", "Google Gemini"),
      healthCheck: vi.fn(
        (signal?: AbortSignal) =>
          new Promise((_resolve, reject) => {
            capturedSignal = signal;
            signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      ),
    } as unknown as CloudProvider;
    const registry = new CloudProviderRegistry();
    registry.register(provider);
    const ipcMain = makeIpcMain();
    const operationTracker = new ProviderOperationTracker();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: registry,
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      operationTracker,
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL,
    ) as (event: unknown, request: unknown) => Promise<any>;
    const resultPromise = handler(
      { sender: makeSender() },
      { providerId: "gemini" },
    );

    await vi.waitFor(() => expect(capturedSignal).toBeDefined());
    expect(operationTracker.cancelValidations()).toBe(1);
    const result = await resultPromise;

    expect(result.success).toBe(true);
    expect(result.data.verified).toBe(false);
    expect(result.data.status).toBe("unavailable");
    expect(result.data.error).toContain("cancelled");
    expect(operationTracker.getStatus().activeCount).toBe(0);
  });

  it("redacts provider authentication details while explaining invalid credentials", async () => {
    const credentialStore = makeCredentialStore();
    credentialStore.getCredentialStatus.mockReturnValue({ configured: true });
    const provider = {
      ...makeProvider("gemini", "Google Gemini"),
      healthCheck: vi.fn(async () => ({
        status: "unavailable" as const,
        error: "401 invalid api key: super-secret",
      })),
    } as unknown as CloudProvider;
    const registry = new CloudProviderRegistry();
    registry.register(provider);
    const ipcMain = makeIpcMain();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: registry,
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL,
    ) as (event: unknown, request: unknown) => Promise<any>;
    const result = await handler(
      { sender: makeSender() },
      { providerId: "gemini" },
    );

    expect(result.data.error).toContain("Authentication failed");
    expect(JSON.stringify(result)).not.toContain("super-secret");
  });

  it("discovers account models, caches them briefly, and keeps unknown capabilities unselectable", async () => {
    const credentialStore = makeCredentialStore();
    credentialStore.getCredentialStatus.mockReturnValue({ configured: true });
    const provider = {
      ...makeProvider("gemini", "Google Gemini", [
        {
          modelId: "known-model",
          displayName: "Known model",
          capabilities: { textGeneration: true, streaming: true },
        },
      ]),
      discoverModels: vi.fn(async () => [
        { modelId: "known-model", displayName: "Known model" },
        { modelId: "new-model", displayName: "New model" },
      ]),
    } as unknown as CloudProvider;
    const registry = new CloudProviderRegistry();
    registry.register(provider);
    const ipcMain = makeIpcMain();
    registerProvidersIpc({
      credentialStore,
      settingsRepository: makeSettingsRepository(),
      cloudRegistry: registry,
      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,
      aiManager: {} as never,
      activeProfileResolver: makeActiveProfileResolver("profile-1"),
      ipcMain,
    });
    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_LIST_MODELS,
    ) as (event: unknown, request: unknown) => Promise<any>;

    const refreshed = await handler(
      { sender: makeSender() },
      { providerId: "gemini", refresh: true },
    );
    const cached = await handler(
      { sender: makeSender() },
      { providerId: "gemini" },
    );

    expect(refreshed.data.source).toBe("discovered");
    expect(refreshed.data.models.find((model: any) => model.modelId === "known-model"))
      .toMatchObject({ accountAvailability: "available", selectable: true });
    expect(refreshed.data.models.find((model: any) => model.modelId === "new-model"))
      .toMatchObject({ accountAvailability: "available", selectable: false });
    expect(cached.data.fetchedAt).toBe(refreshed.data.fetchedAt);
    expect(provider.discoverModels).toHaveBeenCalledTimes(1);
  });

  it("verify-credential reports not configured when no key stored", async () => {
    const credentialStore = makeCredentialStore();

    credentialStore.getCredentialStatus.mockReturnValue({
      configured: false,

      maskedKey: undefined,
    });

    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore,

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: new CloudProviderRegistry(),

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler(
      { sender: makeSender() },

      { providerId: "gemini" },
    );

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.verified).toBe(false);
      expect(result.data.status).toBe("unavailable");
    }
  });

  it("set-preferred-model persists the model selection", async () => {
    const settingsRepository = makeSettingsRepository();
    const credentialStore = makeCredentialStore();
    credentialStore.getCredentialStatus.mockReturnValue({ configured: true });
    const registry = new CloudProviderRegistry();
    registry.register({
      ...makeProvider("gemini", "Google Gemini", [
        { modelId: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash", capabilities: { textGeneration: true } },
      ]),
      discoverModels: vi.fn(async () => [
        { modelId: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash" },
      ]),
    } as unknown as CloudProvider);

    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore,

      settingsRepository,

      cloudRegistry: registry,

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    const handlers = handlerMap(ipcMain);
    const listModelsHandler = handlers.get(
      IPC_CHANNELS.PROVIDERS_LIST_MODELS,
    ) as (event: unknown, request?: unknown) => Promise<unknown>;
    await listModelsHandler(
      { sender: makeSender() },
      { providerId: "gemini", refresh: true },
    );

    const handler = handlers.get(
      IPC_CHANNELS.PROVIDERS_SET_PREFERRED_MODEL,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler(
      { sender: makeSender() },

      { providerId: "gemini", modelId: "gemini-2.5-flash" },
    );

    expect(result.success).toBe(true);

    expect(settingsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: "profile-1",

        providerId: "gemini",

        preferredModel: "gemini-2.5-flash",
      }),
    );
  });

  it("set-execution-mode persists the mode", async () => {
    const settingsRepository = makeSettingsRepository();

    const ipcMain = makeIpcMain();

    registerProvidersIpc({
      credentialStore: makeCredentialStore(),

      settingsRepository,

      cloudRegistry: new CloudProviderRegistry(),

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    const handler = handlerMap(ipcMain).get(
      IPC_CHANNELS.PROVIDERS_SET_EXECUTION_MODE,
    ) as (event: unknown, request?: unknown) => unknown;

    const result = await handler(
      { sender: makeSender() },

      { mode: "hybrid" },
    );

    expect(result.success).toBe(true);

    expect(settingsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: "profile-1",

        providerId: "__execution_mode__",

        executionMode: "hybrid",
      }),
    );
  });

  it("cleanup removes the registered handlers", () => {
    const ipcMain = makeIpcMain();

    const cleanup = registerProvidersIpc({
      credentialStore: makeCredentialStore(),

      settingsRepository: makeSettingsRepository(),

      cloudRegistry: new CloudProviderRegistry(),

      cloudExecutionPolicy: {} as unknown as CloudExecutionPolicy,

      aiManager: {} as never,

      activeProfileResolver: makeActiveProfileResolver("profile-1"),

      ipcMain,
    });

    cleanup();

    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      IPC_CHANNELS.PROVIDERS_GET_STATUS,
    );
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      IPC_CHANNELS.PROVIDERS_SAVE_CREDENTIAL,
    );
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      IPC_CHANNELS.PROVIDERS_DELETE_CREDENTIAL,
    );
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      IPC_CHANNELS.PROVIDERS_VERIFY_CREDENTIAL,
    );
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      IPC_CHANNELS.PROVIDERS_LIST_MODELS,
    );
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      IPC_CHANNELS.PROVIDERS_SET_PREFERRED_MODEL,
    );
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      IPC_CHANNELS.PROVIDERS_SET_EXECUTION_MODE,
    );
  });
});
