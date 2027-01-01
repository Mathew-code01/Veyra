import type { CloudProvider } from "../../CloudProvider";
import type { CloudCapabilities } from "../../CloudCapabilities";
import { createCloudCapabilities } from "../../CloudCapabilities";
import type { CloudModel, DiscoveredCloudModel } from "../../CloudModel";
import type { CloudProviderConfig } from "../../CloudProviderConfig";
import type {
  CloudExecutionOptions,
  CloudMessage,
  CloudRequest,
} from "../../contracts/CloudRequest";
import type { CloudResponse, CloudTextResponse } from "../../contracts/CloudResponse";
import type { CloudHealth } from "../../contracts/CloudHealth";
import type { CloudStream } from "../../contracts/CloudStream";

import { CloudError } from "../../contracts/CloudError";
import { CloudHttpClient } from "../../CloudHttpClient";
import {
  CredentialBoundModelCache,
  createStream,
  resolveCredential,
  sanitizeProviderError,
  type CloudProviderDependencies,
} from "../../CloudProviderSupport";
import { ANTHROPIC_MODELS } from "./AnthropicModels";

type AnthropicTextRequest = Extract<
  CloudRequest,
  { type: "text_generation" | "vision" }
>;

const ANTHROPIC_VERSION = "2023-06-01";
const MODEL_CATALOG_TTL_MS = 60_000;

export class AnthropicProvider implements CloudProvider {
  public readonly id = "anthropic";

  public readonly name = "Anthropic Claude";

  public readonly config: CloudProviderConfig;

  public readonly capabilities: CloudCapabilities = Object.freeze({
    textGeneration: true,
    streaming: true,
    vision: true,
    speechToText: false,
    textToSpeech: false,
    embeddings: false,
    documentAnalysis: false,
    structuredOutput: true,
    toolCalling: false,
  });

  private readonly http: CloudHttpClient;

  private readonly credentialResolver: NonNullable<
    CloudProviderDependencies["credentialResolver"]
  >;

  private readonly modelCache =
    new CredentialBoundModelCache<readonly DiscoveredCloudModel[]>(
      MODEL_CATALOG_TTL_MS,
    );

  private discoveredModels: readonly CloudModel[] = [];

  public constructor(
    config: CloudProviderConfig,
    dependencies: CloudProviderDependencies,
  ) {
    if (config.id !== this.id) {
      throw new CloudError(
        `AnthropicProvider requires provider ID "anthropic", received "${config.id}".`,
        "CONFIGURATION",
        { providerId: this.id },
      );
    }
    if (!dependencies.credentialResolver) {
      throw new CloudError("AnthropicProvider requires a credential resolver.", "CONFIGURATION", {
        providerId: this.id,
      });
    }
    this.config = config;
    this.http = dependencies.http ?? new CloudHttpClient();
    this.credentialResolver = dependencies.credentialResolver;
  }

  public get models(): readonly CloudModel[] {
    const merged = new Map<string, CloudModel>();
    for (const model of ANTHROPIC_MODELS) merged.set(model.modelId, model);
    for (const model of this.discoveredModels) merged.set(model.modelId, model);
    return Object.freeze([...merged.values()]);
  }

  public acceptDiscoveredModels(models: readonly DiscoveredCloudModel[]): void {
    this.discoveredModels = Object.freeze(
      models.map((model) => this.toCloudModel(model)),
    );
  }

  public async execute(
    request: CloudRequest,
    options: CloudExecutionOptions = {},
  ): Promise<CloudResponse> {
    if (request.type !== "text_generation" && request.type !== "vision") {
      throw new CloudError(`Anthropic does not support "${request.type}" through this adapter.`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    return this.generate(request, options);
  }

  private async generate(
    request: AnthropicTextRequest,
    options: CloudExecutionOptions,
  ): Promise<CloudTextResponse> {
    const apiKey = await resolveCredential(this.config, this.credentialResolver);
    const requestedModel =
      request.model ?? options.preferredModel ?? this.config.defaultModels?.text_generation;
    if (!requestedModel) {
      throw new CloudError("No Anthropic model was selected.", "CONFIGURATION", {
        retryable: false,
        providerId: this.id,
      });
    }
    const remoteModel = await this.getRemoteModel(apiKey, requestedModel, options.signal);
    const model = this.resolveAvailableModel(requestedModel, [remoteModel]);
    this.assertRequestSupport(request, model);

    let response: AnthropicResponse;
    try {
      response = await this.http.json<AnthropicResponse>({
        url: `${this.baseUrl()}/messages`,
        method: "POST",
        headers: this.headers(apiKey),
        body: this.createBody(request, model, false),
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? this.config.timeoutMs,
      });
    } catch (error) {
      throw sanitizeProviderError(error, this.id, model.modelId);
    }
    const text = (response.content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text as string)
      .join("");
    if (!response.id || !Array.isArray(response.content)) {
      throw new CloudError("Anthropic returned an invalid Messages response.", "INVALID_RESPONSE", {
        retryable: false,
        providerId: this.id,
      });
    }
    return {
      type: request.type,
      providerId: this.id,
      model: model.modelId,
      text,
      finishReason: response.stop_reason ?? undefined,
      usage: response.usage
        ? {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
            totalTokens:
              response.usage.input_tokens !== undefined &&
              response.usage.output_tokens !== undefined
                ? response.usage.input_tokens + response.usage.output_tokens
                : undefined,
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
      throw new CloudError(`Anthropic streaming does not support "${request.type}".`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    const requestedModel =
      request.model ?? options.preferredModel ?? this.config.defaultModels?.text_generation;
    if (!requestedModel) {
      throw new CloudError("No Anthropic model was selected.", "CONFIGURATION", {
        retryable: false,
        providerId: this.id,
      });
    }

    return createStream(
      this.id,
      requestedModel,
      async (signal) => {
        const apiKey = await resolveCredential(this.config, this.credentialResolver);
        const remoteModel = await this.getRemoteModel(
          apiKey,
          requestedModel,
          signal,
        );
        const model = this.resolveAvailableModel(requestedModel, [remoteModel]);
        this.assertRequestSupport(request, model);
        try {
          return await this.http.raw({
            url: `${this.baseUrl()}/messages`,
            method: "POST",
            headers: {
              ...this.headers(apiKey),
              Accept: "text/event-stream",
              "Content-Type": "application/json",
            },
            body: JSON.stringify(this.createBody(request, model, true)),
            signal,
            timeoutMs: options.timeoutMs ?? this.config.timeoutMs,
          });
        } catch (error) {
          throw sanitizeProviderError(error, this.id, model.modelId);
        }
      },
      (payload, sequence) => this.parseStreamEvent(payload, sequence, requestedModel),
      options.signal,
    );
  }

  public async healthCheck(signal?: AbortSignal): Promise<CloudHealth> {
    const startedAt = Date.now();
    try {
      const apiKey = await resolveCredential(this.config, this.credentialResolver);
      const models = await this.getAccountModels(apiKey, signal, true);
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
    const models = await this.discoverModelsWithCredential(apiKey, signal);
    this.acceptDiscoveredModels(models);
    return models;
  }

  public async discoverModelsWithCredential(
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<readonly DiscoveredCloudModel[]> {
    return this.modelCache.get(apiKey, async () => {
      try {
        const models: DiscoveredCloudModel[] = [];
        let afterId: string | undefined;
        for (let page = 0; page < 10; page += 1) {
          const url = new URL(`${this.baseUrl()}/models`);
          url.searchParams.set("limit", "1000");
          url.searchParams.append("lifecycle[]", "active");
          url.searchParams.append("lifecycle[]", "deprecated");
          url.searchParams.append("lifecycle[]", "retired");
          if (afterId) url.searchParams.set("after_id", afterId);
          const payload = await this.http.json<AnthropicModelListResponse>({
            url: url.toString(),
            method: "GET",
            headers: this.headers(apiKey),
            signal,
            timeoutMs: Math.min(this.config.timeoutMs, 10_000),
          });
          for (const model of payload.data ?? []) {
            if (!model.id) continue;
            models.push(this.toDiscoveredModel(model));
          }
          if (!payload.has_more || !payload.last_id || payload.last_id === afterId) break;
          afterId = payload.last_id;
        }
        const unique = new Map(models.map((model) => [model.modelId, model]));
        return Object.freeze([...unique.values()]);
      } catch (error) {
        throw sanitizeProviderError(error, this.id);
      }
    });
  }

  private async getRemoteModel(
    apiKey: string,
    modelId: string,
    signal?: AbortSignal,
  ): Promise<DiscoveredCloudModel> {
    try {
      const response = await this.http.json<AnthropicModelInfo>({
        url: `${this.baseUrl()}/models/${encodeURIComponent(modelId)}`,
        method: "GET",
        headers: this.headers(apiKey),
        signal,
        timeoutMs: Math.min(this.config.timeoutMs, 10_000),
      });
      if (response.id !== modelId) {
        throw new CloudError(
          `Anthropic did not confirm selected model "${modelId}". Refresh models and choose an available model.`,
          "MODEL_NOT_FOUND",
          { retryable: false, providerId: this.id },
        );
      }
      return this.toDiscoveredModel(response);
    } catch (error) {
      throw sanitizeProviderError(error, this.id, modelId);
    }
  }

  private async getAccountModels(
    apiKey: string,
    signal?: AbortSignal,
    refresh = false,
  ) {
    if (refresh) this.modelCache.clear();
    const models = await this.discoverModelsWithCredential(apiKey, signal);
    this.acceptDiscoveredModels(models);
    return models;
  }

  private resolveAvailableModel(
    modelId: string | undefined,
    discovered: readonly DiscoveredCloudModel[],
  ): CloudModel {
    const accountModel = discovered.find((model) => model.modelId === modelId);
    if (!modelId || !accountModel) {
      throw new CloudError(
        `The selected Anthropic model "${modelId ?? ""}" is not currently available to this API account. Refresh models and choose an available model.`,
        "MODEL_NOT_FOUND",
        { retryable: false, providerId: this.id },
      );
    }
    const model = this.toCloudModel(accountModel);
    if (model.lifecycle === "retired") {
      throw new CloudError(
        `Anthropic model "${modelId}" is retired. Refresh the model list and select another model; VEYRA will not switch automatically.`,
        "MODEL_UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    return model;
  }

  private assertRequestSupport(
    request: AnthropicTextRequest,
    model: CloudModel,
  ): void {
    if (request.type === "vision" && !model.capabilities.vision) {
      throw new CloudError(`Anthropic model "${model.modelId}" has no verified image-input support.`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    if (request.options?.tools?.length) {
      throw new CloudError("Tool calling is not exposed by VEYRA's Anthropic adapter yet.", "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    if (request.options?.responseFormat === "json" && !model.capabilities.structuredOutput) {
      throw new CloudError(`Anthropic model "${model.modelId}" has no verified structured-output support.`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    if (request.messages.some((message) => message.role === "tool")) {
      throw new CloudError("Anthropic tool-result messages are not supported by this adapter.", "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
  }

  private createBody(
    request: AnthropicTextRequest,
    model: CloudModel,
    stream: boolean,
  ): Record<string, unknown> {
    const system = request.messages
      .filter((message) => message.role === "system")
      .map((message) => {
        if (typeof message.content !== "string") {
          throw new CloudError("Anthropic system messages must contain text only.", "UNSUPPORTED", {
            retryable: false,
            providerId: this.id,
          });
        }
        return message.content;
      })
      .join("\n\n");
    const messages = request.messages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role,
        content: this.toContent(message),
      }));
    const outputLimit = model.maxOutputTokens ?? 8192;
    return {
      model: model.modelId,
      max_tokens: Math.max(
        1,
        Math.min(request.options?.maxOutputTokens ?? 1024, outputLimit),
      ),
      messages,
      ...(system ? { system } : {}),
      ...(request.options?.temperature !== undefined
        ? { temperature: request.options.temperature }
        : {}),
      ...(request.options?.topP !== undefined ? { top_p: request.options.topP } : {}),
      ...(request.options?.stopSequences?.length
        ? { stop_sequences: request.options.stopSequences }
        : {}),
      ...(request.options?.responseFormat === "json"
        ? {
            output_config: {
              format: {
                type: "json_schema",
                schema: { type: "object" },
              },
            },
          }
        : {}),
      stream,
    };
  }

  private toContent(message: CloudMessage): string | readonly Record<string, unknown>[] {
    if (typeof message.content === "string") return message.content;
    return message.content.map((part) =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : part.source.type === "url"
          ? {
              type: "image",
              source: { type: "url", url: part.source.url },
            }
          : {
              type: "image",
              source: {
                type: "base64",
                media_type: part.source.mediaType,
                data: part.source.data,
              },
            },
    );
  }

  private toDiscoveredModel(model: AnthropicModelInfo): DiscoveredCloudModel {
    const capabilities = model.capabilities ?? {};
    const supported = (name: string) => {
      const value = capabilities[name];
      return typeof value === "object" && value !== null &&
        (value as { supported?: unknown }).supported === true;
    };
    return Object.freeze({
      modelId: model.id,
      displayName: model.display_name ?? model.id,
      capabilities: createCloudCapabilities({
        textGeneration: model.lifecycle !== "retired",
        streaming: model.lifecycle !== "retired",
        vision: supported("image_input"),
        structuredOutput: supported("structured_outputs"),
      }),
      contextWindow: model.max_input_tokens ?? undefined,
      maxOutputTokens: model.max_tokens ?? undefined,
      lifecycle: model.lifecycle,
      retirementDate: model.retires_at ?? undefined,
    });
  }

  private toCloudModel(model: DiscoveredCloudModel): CloudModel {
    const curated = ANTHROPIC_MODELS.find((candidate) => candidate.modelId === model.modelId);
    return Object.freeze({
      id: model.modelId,
      providerId: this.id,
      modelId: model.modelId,
      displayName: model.displayName,
      modalities: model.capabilities?.vision
        ? (["text", "vision", "multimodal"] as const)
        : (["text"] as const),
      tasks: model.capabilities?.vision
        ? (["text_generation", "vision"] as const)
        : (["text_generation"] as const),
      capabilities: createCloudCapabilities({
        textGeneration: model.capabilities?.textGeneration ?? true,
        streaming: model.capabilities?.streaming ?? true,
        vision: model.capabilities?.vision ?? false,
        structuredOutput: model.capabilities?.structuredOutput ?? false,
      }),
      contextWindow: model.contextWindow,
      maxOutputTokens: model.maxOutputTokens,
      production: model.lifecycle !== "retired",
      lifecycle: model.lifecycle,
      limitations: ["Tool calling is not exposed by VEYRA's Anthropic adapter."],
      metadata: {
        ...(model.retirementDate ? { retirementDate: model.retirementDate } : {}),
        ...(curated?.metadata ?? {}),
      },
    });
  }

  private parseStreamEvent(payload: unknown, sequence: number, model: string) {
    if (typeof payload !== "object" || payload === null) return null;
    const event = payload as AnthropicStreamEvent;
    if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
      return {
        type: "text_delta" as const,
        data: { text: event.delta.text ?? "" },
        sequence,
        providerId: this.id,
        model,
        timestamp: Date.now(),
      };
    }
    if (event.type === "message_stop") {
      return {
        type: "done" as const,
        data: event,
        sequence,
        providerId: this.id,
        model,
        timestamp: Date.now(),
      };
    }
    if (event.type === "error") {
      return {
        type: "error" as const,
        data: event.error ?? event,
        sequence,
        providerId: this.id,
        model,
        timestamp: Date.now(),
      };
    }
    if (event.type === "message_delta" && event.usage) {
      return {
        type: "usage" as const,
        data: event.usage,
        sequence,
        providerId: this.id,
        model,
        timestamp: Date.now(),
      };
    }
    return null;
  }

  private headers(apiKey: string): Record<string, string> {
    return {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      ...(this.config.headers ?? {}),
    };
  }

  private baseUrl(): string {
    return this.config.baseUrl.replace(/\/+$/, "") || "https://api.anthropic.com/v1";
  }
}

interface AnthropicModelListResponse {
  readonly data?: readonly AnthropicModelInfo[];
  readonly has_more?: boolean;
  readonly last_id?: string | null;
}

interface AnthropicModelInfo {
  readonly id: string;
  readonly display_name?: string;
  readonly lifecycle?: "active" | "deprecated" | "retired";
  readonly max_input_tokens?: number | null;
  readonly max_tokens?: number | null;
  readonly capabilities?: Readonly<Record<string, unknown>>;
  readonly retires_at?: string | null;
}

interface AnthropicResponse {
  readonly id?: string;
  readonly stop_reason?: string | null;
  readonly content?: readonly {
    readonly type?: string;
    readonly text?: unknown;
  }[];
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
  };
}

interface AnthropicStreamEvent {
  readonly type?: string;
  readonly delta?: {
    readonly type?: string;
    readonly text?: string;
  };
  readonly usage?: unknown;
  readonly error?: unknown;
}
