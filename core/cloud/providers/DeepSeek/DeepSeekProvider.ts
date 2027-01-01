import type { CloudCapabilities } from "../../CloudCapabilities";
import { createCloudCapabilities } from "../../CloudCapabilities";
import type { CloudCredentialResolver } from "../../CloudCredential";
import type { CloudModel, DiscoveredCloudModel } from "../../CloudModel";
import type { CloudProvider } from "../../CloudProvider";
import type { CloudProviderConfig } from "../../CloudProviderConfig";
import {
  CredentialBoundModelCache,
  createAuthorizationHeaders,
  createStream,
  resolveCredential,
  sanitizeProviderError,
} from "../../CloudProviderSupport";
import type { CloudProviderDependencies } from "../../CloudProviderSupport";
import { CloudHttpClient } from "../../CloudHttpClient";
import type {
  CloudExecutionOptions,
  CloudMessage,
  CloudRequest,
} from "../../contracts/CloudRequest";
import type { CloudResponse, CloudTextResponse } from "../../contracts/CloudResponse";
import type { CloudStream } from "../../contracts/CloudStream";
import type { CloudHealth } from "../../contracts/CloudHealth";
import { CloudError } from "../../contracts/CloudError";
import { DEEPSEEK_MODELS } from "./DeepSeekModels";

const MODEL_CATALOG_TTL_MS = 15_000;

type DeepSeekTextRequest = Extract<
  CloudRequest,
  { type: "text_generation" | "vision" }
>;

interface DeepSeekApiModel {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly context_window?: unknown;
  readonly max_output_tokens?: unknown;
  readonly input_modalities?: unknown;
  readonly output_modalities?: unknown;
}

interface DeepSeekModelList {
  readonly data?: readonly DeepSeekApiModel[];
}

interface DeepSeekCompletion {
  readonly id?: string;
  readonly choices?: readonly {
    readonly message?: { readonly content?: string | null };
    readonly finish_reason?: string | null;
  }[];
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
  };
}

interface DeepSeekStreamChunk {
  readonly choices?: readonly {
    readonly delta?: { readonly content?: string | null };
    readonly finish_reason?: string | null;
  }[];
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
  } | null;
}

export class DeepSeekProvider implements CloudProvider {
  public readonly id = "deepseek";
  public readonly name = "DeepSeek";
  public readonly config: CloudProviderConfig;
  public readonly capabilities: CloudCapabilities = createCloudCapabilities({
    textGeneration: true,
    streaming: true,
    vision: true,
    structuredOutput: true,
    toolCalling: false,
  });

  private discoveredModels: readonly CloudModel[] = [];
  private readonly http: CloudHttpClient;
  private readonly credentialResolver: CloudCredentialResolver;
  private readonly modelCache = new CredentialBoundModelCache<
    readonly DiscoveredCloudModel[]
  >(MODEL_CATALOG_TTL_MS);

  public constructor(
    config: CloudProviderConfig,
    dependencies: CloudProviderDependencies,
  ) {
    if (config.id !== this.id) {
      throw new CloudError(
        `DeepSeekProvider requires provider ID "deepseek", received "${config.id}".`,
        "CONFIGURATION",
        { providerId: this.id },
      );
    }
    if (!dependencies.credentialResolver) {
      throw new CloudError(
        "DeepSeekProvider requires a credential resolver.",
        "CONFIGURATION",
        { providerId: this.id },
      );
    }
    this.config = config;
    this.http = dependencies.http ?? new CloudHttpClient();
    this.credentialResolver = dependencies.credentialResolver;
  }

  public get models(): readonly CloudModel[] {
    const merged = new Map<string, CloudModel>();
    for (const model of DEEPSEEK_MODELS) merged.set(model.modelId, model);
    for (const model of this.discoveredModels) merged.set(model.modelId, model);
    return Object.freeze([...merged.values()]);
  }

  public acceptDiscoveredModels(models: readonly DiscoveredCloudModel[]): void {
    this.discoveredModels = Object.freeze(
      models.map((model) => {
        const reviewed = DEEPSEEK_MODELS.find(
          (candidate) => candidate.modelId === model.modelId,
        );
        if (reviewed) {
          return Object.freeze({
            ...reviewed,
            displayName: model.displayName || reviewed.displayName,
            ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
            ...(model.maxOutputTokens
              ? { maxOutputTokens: model.maxOutputTokens }
              : {}),
          });
        }
        return Object.freeze({
          id: model.modelId,
          providerId: this.id,
          modelId: model.modelId,
          displayName: model.displayName,
          modalities: ["text"] as const,
          tasks: [] as const,
          capabilities: createCloudCapabilities(),
          production: false,
          limitations: [
            "This account model has not been reviewed for VEYRA compatibility.",
          ],
        });
      }),
    );
  }

  public async execute(
    request: CloudRequest,
    options: CloudExecutionOptions = {},
  ): Promise<CloudResponse> {
    if (request.type !== "text_generation" && request.type !== "vision") {
      throw new CloudError(
        `DeepSeek does not support "${request.type}" through this adapter.`,
        "UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }

    return this.generate(request, options);
  }

  private async generate(
    request: DeepSeekTextRequest,
    options: CloudExecutionOptions,
  ): Promise<CloudTextResponse> {
    const model = this.resolveSupportedModel(
      request.model ??
        options.preferredModel ??
        this.config.defaultModels?.text_generation,
    );
    if (request.type === "vision" && !model.capabilities.vision) {
      throw new CloudError(
        `DeepSeek model "${model.modelId}" has no verified vision support.`,
        "UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    this.assertRequest(request, model);

    const apiKey = await resolveCredential(this.config, this.credentialResolver);
    await this.assertRemoteModelAvailable(apiKey, model.modelId, options.signal);

    let response: DeepSeekCompletion;
    try {
      response = await this.http.json<DeepSeekCompletion>({
        url: `${this.baseUrl()}/chat/completions`,
        method: "POST",
        headers: {
          ...createAuthorizationHeaders(apiKey, this.config.headers),
          "Content-Type": "application/json",
        },
        body: this.createRequestBody(request, model.modelId, false),
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? this.config.timeoutMs,
      });
    } catch (error) {
      throw sanitizeProviderError(error, this.id, model.modelId);
    }

    const choice = response.choices?.[0];
    if (typeof choice?.message?.content !== "string") {
      throw new CloudError(
        "DeepSeek returned no text completion.",
        "INVALID_RESPONSE",
        { retryable: false, providerId: this.id },
      );
    }
    return {
      type: request.type,
      providerId: this.id,
      model: model.modelId,
      text: choice.message.content,
      finishReason: choice.finish_reason ?? undefined,
      usage: response.usage
        ? {
            inputTokens: response.usage.prompt_tokens,
            outputTokens: response.usage.completion_tokens,
            totalTokens: response.usage.total_tokens,
          }
        : undefined,
      requestId: response.id,
      raw: response,
    };
  }

  public stream(
    request: CloudRequest,
    options: CloudExecutionOptions = {},
  ): CloudStream {
    if (request.type !== "text_generation" && request.type !== "vision") {
      throw new CloudError(
        `DeepSeek streaming does not support "${request.type}".`,
        "UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    const model = this.resolveSupportedModel(
      request.model ??
        options.preferredModel ??
        this.config.defaultModels?.text_generation,
    );
    if (request.type === "vision" && !model.capabilities.vision) {
      throw new CloudError(
        `DeepSeek model "${model.modelId}" has no verified vision support.`,
        "UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    this.assertRequest(request, model);

    return createStream(
      this.id,
      model.modelId,
      async (signal) => {
        const apiKey = await resolveCredential(this.config, this.credentialResolver);
        await this.assertRemoteModelAvailable(apiKey, model.modelId, signal);
        try {
          return await this.http.raw({
            url: `${this.baseUrl()}/chat/completions`,
            method: "POST",
            headers: {
              ...createAuthorizationHeaders(apiKey, this.config.headers),
              Accept: "text/event-stream",
              "Content-Type": "application/json",
            },
            body: JSON.stringify(this.createRequestBody(request, model.modelId, true)),
            signal,
            timeoutMs: options.timeoutMs ?? this.config.timeoutMs,
          });
        } catch (error) {
          throw sanitizeProviderError(error, this.id, model.modelId);
        }
      },
      (payload, sequence) => this.parseStreamChunk(payload, sequence, model.modelId),
      options.signal,
    );
  }

  public async healthCheck(signal?: AbortSignal): Promise<CloudHealth> {
    const startedAt = Date.now();
    try {
      const models = await this.discoverModels(signal);
      return {
        providerId: this.id,
        status: "healthy",
        checkedAt: Date.now(),
        latencyMs: Date.now() - startedAt,
        modelsAvailable: models.length,
      };
    } catch (error) {
      return {
        providerId: this.id,
        status: "unavailable",
        checkedAt: Date.now(),
        latencyMs: Date.now() - startedAt,
        error: sanitizeProviderError(error, this.id).message,
      };
    }
  }

  public async discoverModels(signal?: AbortSignal) {
    const apiKey = await resolveCredential(this.config, this.credentialResolver);
    this.modelCache.clear();
    return this.discoverModelsWithCredential(apiKey, signal);
  }

  public async discoverModelsWithCredential(
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<readonly DiscoveredCloudModel[]> {
    return this.modelCache.get(apiKey, async () => {
      try {
        const response = await this.http.json<DeepSeekModelList>({
          url: `${this.baseUrl()}/models`,
          method: "GET",
          headers: createAuthorizationHeaders(apiKey, this.config.headers),
          signal,
          timeoutMs: Math.min(this.config.timeoutMs, 10_000),
        });
        if (!Array.isArray(response.data)) {
          throw new CloudError(
            "DeepSeek returned an invalid model catalogue.",
            "INVALID_RESPONSE",
            { retryable: false, providerId: this.id },
          );
        }
        return Object.freeze(
          response.data.flatMap((entry) => {
            if (typeof entry.id !== "string" || !entry.id.trim()) return [];
            const contextWindow = positiveInteger(entry.context_window);
            const maxOutputTokens = positiveInteger(entry.max_output_tokens);
            return [
              Object.freeze({
                modelId: entry.id,
                displayName:
                  typeof entry.name === "string" && entry.name.trim()
                    ? entry.name
                    : entry.id,
                ...(contextWindow ? { contextWindow } : {}),
                ...(maxOutputTokens ? { maxOutputTokens } : {}),
              }),
            ];
          }),
        );
      } catch (error) {
        throw sanitizeProviderError(error, this.id);
      }
    });
  }

  private resolveSupportedModel(modelId?: string): CloudModel {
    const model = DEEPSEEK_MODELS.find(
      (candidate) => candidate.modelId === modelId || candidate.id === modelId,
    );
    if (!model) {
      throw new CloudError(
        `VEYRA has no reviewed compatibility mapping for DeepSeek model "${modelId ?? ""}". Refresh models and choose a verified model.`,
        "MODEL_UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    return model;
  }

  private async assertRemoteModelAvailable(
    apiKey: string,
    modelId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const accountModels = await this.discoverModelsWithCredential(apiKey, signal);
    if (!accountModels.some((model) => model.modelId === modelId)) {
      throw new CloudError(
        `DeepSeek no longer lists "${modelId}" as available. Refresh models and choose an available model.`,
        "MODEL_NOT_FOUND",
        { retryable: false, providerId: this.id },
      );
    }
  }

  private assertRequest(
    request: DeepSeekTextRequest,
    model: CloudModel,
  ): void {
    if (
      request.options?.maxOutputTokens !== undefined &&
      request.options.maxOutputTokens > (model.maxOutputTokens ?? 393_216)
    ) {
      throw new CloudError(
        `DeepSeek model "${model.modelId}" supports at most ${model.maxOutputTokens ?? 393_216} output tokens per request.`,
        "INVALID_REQUEST",
        { retryable: false, providerId: this.id },
      );
    }
    if (request.options?.tools?.length) {
      throw new CloudError(
        "Tool calling is not exposed by VEYRA's DeepSeek adapter yet.",
        "UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    if (request.options?.seed !== undefined) {
      throw new CloudError(
        "Seed control is not exposed by VEYRA's DeepSeek adapter.",
        "UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    if (request.messages.some((message) => message.role === "tool")) {
      throw new CloudError(
        "DeepSeek tool-result messages are not supported by this adapter.",
        "UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
  }

  private createRequestBody(
    request: DeepSeekTextRequest,
    modelId: string,
    stream: boolean,
  ): Record<string, unknown> {
    const options = request.options;
    return {
      model: modelId,
      messages: request.messages.map((message) => this.toProviderMessage(message)),
      stream,
      ...(options?.temperature !== undefined
        ? { temperature: options.temperature }
        : {}),
      ...(options?.topP !== undefined ? { top_p: options.topP } : {}),
      ...(options?.maxOutputTokens !== undefined
        ? { max_tokens: options.maxOutputTokens }
        : {}),
      ...(options?.stopSequences?.length
        ? { stop: options.stopSequences }
        : {}),
      ...(options?.responseFormat === "json"
        ? { response_format: { type: "json_object" } }
        : {}),
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    };
  }

  private toProviderMessage(message: CloudMessage): Record<string, unknown> {
    if (typeof message.content === "string") {
      return { role: message.role, content: message.content };
    }
    const content = message.content.map((part) => {
      if (part.type === "text") return { type: "text", text: part.text };
      if (part.source.type === "url") {
        return {
          type: "image_url",
          image_url: { url: part.source.url },
        };
      }
      return {
        type: "image_url",
        image_url: {
          url: `data:${part.source.mediaType};base64,${part.source.data}`,
        },
      };
    });
    return { role: message.role, content };
  }

  private parseStreamChunk(
    payload: unknown,
    sequence: number,
    modelId: string,
  ) {
    if (typeof payload !== "object" || payload === null) return null;
    const chunk = payload as DeepSeekStreamChunk;
    const choice = chunk.choices?.[0];
    const text = choice?.delta?.content;
    if (typeof text === "string" && text.length > 0) {
      return {
        type: "text_delta" as const,
        data: { text },
        sequence,
        providerId: this.id,
        model: modelId,
        timestamp: Date.now(),
      };
    }
    if (chunk.usage) {
      return {
        type: "usage" as const,
        data: {
          inputTokens: chunk.usage.prompt_tokens,
          outputTokens: chunk.usage.completion_tokens,
          totalTokens: chunk.usage.total_tokens,
        },
        sequence,
        providerId: this.id,
        model: modelId,
        timestamp: Date.now(),
      };
    }
    if (choice?.finish_reason) {
      return {
        type: "done" as const,
        data: { finishReason: choice.finish_reason },
        sequence,
        providerId: this.id,
        model: modelId,
        timestamp: Date.now(),
      };
    }
    return {
      type: "metadata" as const,
      data: payload,
      sequence,
      providerId: this.id,
      model: modelId,
      timestamp: Date.now(),
    };
  }

  private baseUrl(): string {
    return this.config.baseUrl.replace(/\/+$/, "");
  }
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
    ? value
    : undefined;
}
