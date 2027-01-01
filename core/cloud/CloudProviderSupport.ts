// ============================================================================
// FILE: core/cloud/CloudProviderSupport.ts
// PURPOSE:
// Shared implementation utilities for cloud providers.
//
// RESPONSIBILITIES:
// - credential resolution
// - authorization headers
// - API-key headers
// - model lookup
// - capability validation
// - SSE parsing
// - cancellable lazy stream creation
// - common content normalization
//
// DOES NOT:
// - choose providers
// - implement fallback policy
// - contain API keys
// - implement interview/business logic
// ============================================================================

import type { CloudCredentialResolver } from "./CloudCredential";

import type { CloudModel, DiscoveredCloudModel } from "./CloudModel";

import type { CloudProviderConfig } from "./CloudProviderConfig";

import type { CloudCapabilities } from "./CloudCapabilities";

import type { CloudExecutionOptions } from "./contracts/CloudRequest";

import type { CloudStream, CloudStreamEvent } from "./contracts/CloudStream";

import { CloudError } from "./contracts/CloudError";

import { CloudHttpClient } from "./CloudHttpClient";

// ============================================================================
// DEPENDENCIES
// ============================================================================

export interface CloudProviderDependencies {
  readonly http?: CloudHttpClient;

  readonly credentialResolver?: CloudCredentialResolver;
}

export interface ResolvedCloudProviderDependencies {
  readonly http: CloudHttpClient;

  readonly credentialResolver: CloudCredentialResolver;
}

export class CredentialBoundModelCache<T> {
  private fingerprint: string | undefined;

  private expiresAt = 0;

  private value: T | undefined;

  public constructor(private readonly ttlMs = 60_000) {}

  public async get(
    credential: string,
    load: () => Promise<T>,
  ): Promise<T> {
    const fingerprint = await fingerprintCredential(credential);
    if (
      fingerprint &&
      this.fingerprint === fingerprint &&
      this.value !== undefined &&
      this.expiresAt > Date.now()
    ) {
      return this.value;
    }

    const value = await load();
    if (fingerprint) {
      this.fingerprint = fingerprint;
      this.expiresAt = Date.now() + this.ttlMs;
      this.value = value;
    }
    return value;
  }

  public async set(credential: string, value: T): Promise<void> {
    const fingerprint = await fingerprintCredential(credential);
    if (!fingerprint) return;
    this.fingerprint = fingerprint;
    this.expiresAt = Date.now() + this.ttlMs;
    this.value = value;
  }

  public clear(): void {
    this.fingerprint = undefined;
    this.expiresAt = 0;
    this.value = undefined;
  }
}

async function fingerprintCredential(credential: string): Promise<string | undefined> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) return undefined;
  const digest = await cryptoApi.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(credential),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

// ============================================================================
// DEPENDENCY RESOLUTION
// ============================================================================

export function resolveProviderDependencies(
  dependencies: CloudProviderDependencies = {},
): ResolvedCloudProviderDependencies {
  if (!dependencies.credentialResolver) {
    throw new CloudError(
      "A CloudCredentialResolver is required.",
      "CONFIGURATION",
      {
        retryable: false,
      },
    );
  }

  return {
    http: dependencies.http ?? new CloudHttpClient(),

    credentialResolver: dependencies.credentialResolver,
  };
}

export async function discoverOpenAICompatibleModels(options: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly http: CloudHttpClient;
  readonly timeoutMs: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}): Promise<readonly DiscoveredCloudModel[]> {
  const payload = await options.http.json<unknown>({
    url: `${options.baseUrl.replace(/\/+$/, "")}/models`,
    method: "GET",
    headers: createAuthorizationHeaders(options.apiKey, options.headers),
    signal: options.signal,
    timeoutMs: Math.min(options.timeoutMs, 10_000),
  });
  const entries = Array.isArray(payload)
    ? payload
    : typeof payload === "object" && payload !== null
      ? (() => {
          const data = (payload as Record<string, unknown>).data;
          const models = (payload as Record<string, unknown>).models;
          return Array.isArray(data) ? data : Array.isArray(models) ? models : [];
        })()
      : [];

  const discovered = new Map<string, DiscoveredCloudModel>();
  for (const entry of entries) {
    if (typeof entry === "string") {
      discovered.set(entry, Object.freeze({ modelId: entry, displayName: entry }));
      continue;
    }
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const modelId = typeof record.id === "string"
      ? record.id
      : typeof record.name === "string"
        ? record.name
        : undefined;
    if (!modelId?.trim()) continue;
    const displayName =
      typeof record.display_name === "string"
        ? record.display_name
        : typeof record.displayName === "string"
          ? record.displayName
          : modelId;
    const retirementDate =
      typeof record.shutdown_date === "string" ? record.shutdown_date : undefined;
    const lifecycle = retirementDate
      ? Date.parse(retirementDate) <= Date.now()
        ? "retired"
        : "deprecated"
      : undefined;
    discovered.set(
      modelId,
      Object.freeze({
        modelId,
        displayName,
        ...(lifecycle ? { lifecycle } : {}),
        ...(retirementDate ? { retirementDate } : {}),
      }),
    );
  }

  return Object.freeze([...discovered.values()]);
}

export async function discoverGeminiModels(options: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly http: CloudHttpClient;
  readonly timeoutMs: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}): Promise<readonly DiscoveredCloudModel[]> {
  const payload = await options.http.json<unknown>({
    url: `${options.baseUrl.replace(/\/+$/, "")}/models`,
    method: "GET",
    headers: createApiKeyHeaders(options.apiKey, options.headers),
    signal: options.signal,
    timeoutMs: Math.min(options.timeoutMs, 10_000),
  });
  if (typeof payload !== "object" || payload === null) return Object.freeze([]);
  const models = (payload as Record<string, unknown>).models;
  if (!Array.isArray(models)) return Object.freeze([]);
  const discovered = models.flatMap((entry): DiscoveredCloudModel[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const record = entry as Record<string, unknown>;
    const methods = record.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes("generateContent")) return [];
    const rawName = typeof record.name === "string" ? record.name : undefined;
    if (!rawName) return [];
    const modelId = rawName.replace(/^models\//, "");
    const displayName =
      typeof record.displayName === "string" ? record.displayName : modelId;
    return [Object.freeze({ modelId, displayName })];
  });
  return Object.freeze(discovered);
}

export function sanitizeProviderError(
  error: unknown,
  providerId: string,
  modelId?: string,
): CloudError {
  const source = error instanceof CloudError ? error : undefined;
  const sourceMessage = source?.message.toLowerCase() ?? "";
  const statusCode = source?.statusCode;
  if (
    statusCode === 402 ||
    /quota|billing|payment required|insufficient funds/.test(sourceMessage)
  ) {
    return new CloudError(
      `${providerId} reports a quota or billing restriction. Check the provider API account's billing and usage limits.`,
      "QUOTA_EXCEEDED",
      { retryable: false, providerId, statusCode },
    );
  }
  if (statusCode === 401) {
    return new CloudError(
      `${providerId} authentication failed. Check that the stored key is current and belongs to this provider.`,
      "UNAUTHORIZED",
      { retryable: false, providerId, statusCode },
    );
  }
  if (statusCode === 403) {
    return new CloudError(
      `${providerId} denied access. Check API permissions and account access.`,
      "FORBIDDEN",
      { retryable: false, providerId, statusCode },
    );
  }
  if (statusCode === 429) {
    return new CloudError(
      `${providerId} is rate-limiting this account. Wait briefly before trying again.`,
      "RATE_LIMITED",
      { retryable: true, providerId, statusCode },
    );
  }
  if (statusCode === 404 && modelId) {
    return new CloudError(
      `Model "${modelId}" was not found by ${providerId}. Refresh models and choose an available model.`,
      "MODEL_NOT_FOUND",
      { retryable: false, providerId, statusCode },
    );
  }
  if (
    /context.{0,20}(length|limit|window)|too many tokens|maximum context/.test(
      sourceMessage,
    )
  ) {
    return new CloudError(
      `${providerId} rejected the request because it exceeds this model's context limit. Shorten the supplied conversation and try again.`,
      "AI_CONTEXT_TOO_LARGE",
      { retryable: false, providerId, statusCode },
    );
  }
  if (statusCode && statusCode >= 500) {
    return new CloudError(
      `${providerId} is temporarily unavailable. Try again later.`,
      "UNAVAILABLE",
      { retryable: true, providerId, statusCode },
    );
  }
  if (source?.code === "TIMEOUT") {
    return new CloudError(`${providerId} request timed out.`, "TIMEOUT", {
      retryable: true,
      providerId,
      statusCode,
    });
  }
  if (source?.code === "ABORTED" || source?.code === "CANCELLED") {
    return new CloudError("The provider request was cancelled.", source.code, {
      retryable: false,
      providerId,
      statusCode,
    });
  }
  if (source?.code === "NETWORK_ERROR") {
    return new CloudError(
      `Could not reach ${providerId}. Check the network connection and try again.`,
      "NETWORK_ERROR",
      { retryable: true, providerId },
    );
  }
  return new CloudError(
    `${providerId} rejected the request. Check the selected model, request limits, and account access.`,
    source?.code ?? "UNKNOWN_ERROR",
    {
      retryable: source?.retryable ?? false,
      providerId,
      statusCode,
      requestId: source?.requestId,
    },
  );
}

// ============================================================================
// CREDENTIALS
// ============================================================================

export async function resolveCredential(
  config: CloudProviderConfig,
  resolver: CloudCredentialResolver,
): Promise<string> {
  if (!config.credential) {
    throw new CloudError(
      `No credential is configured for cloud provider "${config.id}".`,
      "CONFIGURATION",
      {
        retryable: false,
        providerId: config.id,
      },
    );
  }

  const value = await resolver.resolve(config.credential);

  if (!value || !value.trim()) {
    throw new CloudError(
      `Credential "${config.credential.id}" for provider "${config.id}" could not be resolved.`,
      "UNAUTHORIZED",
      {
        retryable: false,
        providerId: config.id,
      },
    );
  }

  return value.trim();
}

// ============================================================================
// MODEL RESOLUTION
// ============================================================================

export function resolveModel(
  models: readonly CloudModel[],
  modelId?: string,
  fallbackModelId?: string,
): CloudModel {
  const requested = modelId?.trim() || fallbackModelId?.trim();

  if (!requested) {
    throw new CloudError("No cloud model was specified.", "CONFIGURATION", {
      retryable: false,
    });
  }

  const model = models.find(
    (candidate) =>
      candidate.modelId === requested || candidate.id === requested,
  );

  if (!model) {
    throw new CloudError(
      `Cloud model "${requested}" is not registered.`,
      "NOT_FOUND",
      {
        retryable: false,
        details: {
          requestedModel: requested,
        },
      },
    );
  }

  return model;
}

// ============================================================================
// CAPABILITY VALIDATION
// ============================================================================

export function assertCapability(
  capabilities: CloudCapabilities,
  capability:
    | "textGeneration"
    | "streaming"
    | "vision"
    | "speechToText"
    | "textToSpeech"
    | "embeddings"
    | "documentAnalysis",
  providerId: string,
): void {
  if (!capabilities[capability]) {
    throw new CloudError(
      `Provider "${providerId}" does not support "${capability}".`,
      "UNSUPPORTED",
      {
        retryable: false,
        providerId,
      },
    );
  }
}

// ============================================================================
// AUTH HEADERS
// ============================================================================

export function createAuthorizationHeaders(
  apiKey: string,
  additionalHeaders: Readonly<Record<string, string>> | undefined = undefined,
): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    ...(additionalHeaders ?? {}),
  };
}

export function createApiKeyHeaders(
  apiKey: string,
  additionalHeaders: Readonly<Record<string, string>> | undefined = undefined,
): Record<string, string> {
  return {
    "x-goog-api-key": apiKey,
    ...(additionalHeaders ?? {}),
  };
}

// ============================================================================
// STREAMING
// ============================================================================

export type CloudStreamResponseSource =
  Response | ((signal: AbortSignal) => Response | Promise<Response>);

function createLinkedAbortController(externalSignal?: AbortSignal): {
  readonly controller: AbortController;
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();

  if (!externalSignal) {
    return {
      controller,
      signal: controller.signal,
      cleanup: () => undefined,
    };
  }

  const abortFromExternal = (): void => {
    controller.abort();
  };

  if (externalSignal.aborted) {
    controller.abort();
  } else {
    externalSignal.addEventListener("abort", abortFromExternal, {
      once: true,
    });
  }

  return {
    controller,
    signal: controller.signal,
    cleanup: () => {
      externalSignal.removeEventListener("abort", abortFromExternal);
    },
  };
}

/**
 * Creates a CloudStream synchronously while allowing the underlying
 * network request and credential resolution to happen lazily.
 *
 * This is important because CloudProvider.stream() is intentionally
 * synchronous at the contract level.
 */
export function createStream(
  providerId: string,
  model: string,
  responseSource: CloudStreamResponseSource,
  parser: (payload: unknown, sequence: number) => CloudStreamEvent | null,
  externalSignal?: AbortSignal,
): CloudStream {
  const linked = createLinkedAbortController(externalSignal);

  let cancelled = false;

  const startedAt = Date.now();

  const stream = async function* (): AsyncGenerator<CloudStreamEvent> {
    let response: Response;

    try {
      if (cancelled || linked.signal.aborted) {
        return;
      }

      response =
        typeof responseSource === "function"
          ? await responseSource(linked.signal)
          : responseSource;

      if (cancelled || linked.signal.aborted) {
        return;
      }

      if (!response.body) {
        throw new CloudError(
          "Cloud provider returned an empty streaming body.",
          "INVALID_RESPONSE",
          {
            retryable: false,
            providerId,
          },
        );
      }

      const reader = response.body.getReader();

      const decoder = new TextDecoder();

      let buffer = "";

      let sequence = 0;

      try {
        while (!cancelled && !linked.signal.aborted) {
          const result = await reader.read();

          if (result.done) {
            break;
          }

          buffer += decoder.decode(result.value, {
            stream: true,
          });

          const events = buffer.split(/\r?\n\r?\n/);

          buffer = events.pop() ?? "";

          for (const event of events) {
            if (cancelled || linked.signal.aborted) {
              break;
            }

            const payload = parseSSEPayload(event);

            if (payload === null) {
              continue;
            }

            if (payload === "[DONE]") {
              yield {
                type: "done",
                sequence: sequence++,
                providerId,
                model,
                timestamp: Date.now(),
              };

              cancelled = true;

              break;
            }

            const parsed = safeJsonParse(payload);

            if (parsed === undefined) {
              continue;
            }

            const mapped = parser(parsed, sequence++);

            if (mapped) {
              yield mapped;

              if (mapped.type === "done") {
                cancelled = true;
                break;
              }
            }
          }
        }

        if (!cancelled && !linked.signal.aborted && buffer.trim()) {
          const payload = parseSSEPayload(buffer);

          if (payload && payload !== "[DONE]") {
            const parsed = safeJsonParse(payload);

            if (parsed !== undefined) {
              const mapped = parser(parsed, sequence++);

              if (mapped) {
                yield mapped;
              }
            }
          }
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // The stream may already have been closed or aborted.
        }
      }
    } finally {
      linked.cleanup();
    }
  };

  const iterator = stream();

  return {
    providerId,

    model,

    startedAt,

    cancel: () => {
      if (cancelled) {
        return;
      }

      cancelled = true;

      linked.controller.abort();
    },

    [Symbol.asyncIterator]() {
      return iterator;
    },
  };
}

// ============================================================================
// SSE
// ============================================================================

export function parseSSEPayload(event: string): string | null {
  const lines = event.split(/\r?\n/);

  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (!dataLines.length) {
    return null;
  }

  return dataLines.join("\n").trim();
}

// ============================================================================
// SAFE JSON
// ============================================================================

export function safeJsonParse(value: string): unknown | undefined {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

// ============================================================================
// CONTENT HELPERS
// ============================================================================

export function normalizeContent(content: string | readonly unknown[]): string {
  if (typeof content === "string") {
    return content;
  }

  return content
    .map((part) => {
      if (
        typeof part === "object" &&
        part !== null &&
        "text" in part &&
        typeof (
          part as {
            text?: unknown;
          }
        ).text === "string"
      ) {
        return (
          part as {
            text: string;
          }
        ).text;
      }

      return "";
    })
    .filter(Boolean)
    .join("");
}

export function toOpenAIMessageContent(
  content: string | readonly unknown[],
): string | readonly unknown[] {
  if (typeof content === "string") {
    return content;
  }

  return content;
}

// ============================================================================
// TIMEOUT
// ============================================================================

export function createTimeoutOptions(
  options: CloudExecutionOptions | undefined,
  providerTimeoutMs: number,
): {
  readonly signal?: AbortSignal;
  readonly timeoutMs: number;
} {
  return {
    signal: options?.signal,

    timeoutMs: options?.timeoutMs ?? providerTimeoutMs,
  };
}
