import type { CloudProvider } from "../../CloudProvider";
import type { CloudCapabilities } from "../../CloudCapabilities";
import type { CloudModel } from "../../CloudModel";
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
  createAuthorizationHeaders,
  createStream,
  discoverOpenAICompatibleModels,
  resolveCredential,
  resolveModel,
  sanitizeProviderError,
  type CloudProviderDependencies,
} from "../../CloudProviderSupport";
import { OPENAI_MODELS } from "./OpenAIModels";

type OpenAITextRequest = Extract<
  CloudRequest,
  { type: "text_generation" | "vision" }
>;

const MODEL_CATALOG_TTL_MS = 60_000;

export class OpenAIProvider implements CloudProvider {
  public readonly id = "openai";

  public readonly name = "OpenAI";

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

  public readonly models: readonly CloudModel[] = OPENAI_MODELS;

  private readonly http: CloudHttpClient;

  private readonly credentialResolver: NonNullable<
    CloudProviderDependencies["credentialResolver"]
  >;

  private readonly modelCache =
    new CredentialBoundModelCache<Awaited<ReturnType<typeof discoverOpenAICompatibleModels>>>(
      MODEL_CATALOG_TTL_MS,
    );

  public constructor(
    config: CloudProviderConfig,
    dependencies: CloudProviderDependencies,
  ) {
    if (config.id !== this.id) {
      throw new CloudError(
        `OpenAIProvider requires provider ID "openai", received "${config.id}".`,
        "CONFIGURATION",
        { providerId: this.id },
      );
    }
    if (!dependencies.credentialResolver) {
      throw new CloudError("OpenAIProvider requires a credential resolver.", "CONFIGURATION", {
        providerId: this.id,
      });
    }
    this.config = config;
    this.http = dependencies.http ?? new CloudHttpClient();
    this.credentialResolver = dependencies.credentialResolver;
  }

  public async execute(
    request: CloudRequest,
    options: CloudExecutionOptions = {},
  ): Promise<CloudResponse> {
    if (request.type !== "text_generation" && request.type !== "vision") {
      throw new CloudError(`OpenAI does not support "${request.type}" through this adapter.`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    return this.generate(request, options);
  }

  private async generate(
    request: OpenAITextRequest,
    options: CloudExecutionOptions,
  ): Promise<CloudTextResponse> {
    const apiKey = await resolveCredential(this.config, this.credentialResolver);
    const requestedModel =
      request.model ?? options.preferredModel ?? this.config.defaultModels?.text_generation;
    const model = this.resolveSupportedModel(requestedModel);
    const remoteModel = await this.getRemoteModel(apiKey, model.modelId, options.signal);
    this.assertRemoteModelAvailable(remoteModel, model.modelId);
    if (model.lifecycle === "retired") {
      throw this.retiredModelError(model.modelId);
    }
    if (request.type === "vision" && !model.capabilities.vision) {
      throw new CloudError(`OpenAI model "${model.modelId}" has no verified vision support.`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    this.assertRequestOptions(request);

    let response: OpenAIResponse;
    try {
      response = await this.http.json<OpenAIResponse>({
        url: `${this.baseUrl()}/responses`,
        method: "POST",
        headers: createAuthorizationHeaders(apiKey, this.config.headers),
        body: this.createBody(request, model.modelId, false),
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? this.config.timeoutMs,
      });
    } catch (error) {
      throw sanitizeProviderError(error, this.id, model.modelId);
    }
    const text = this.extractOutputText(response);
    if (text === undefined) {
      throw new CloudError("OpenAI returned no text output.", "INVALID_RESPONSE", {
        retryable: false,
        providerId: this.id,
      });
    }
    return {
      type: request.type,
      providerId: this.id,
      model: model.modelId,
      text,
      finishReason: response.status,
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
      throw new CloudError(`OpenAI streaming does not support "${request.type}".`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    const requestedModel =
      request.model ?? options.preferredModel ?? this.config.defaultModels?.text_generation;
    const knownModel = this.resolveSupportedModel(requestedModel);
    if (!knownModel?.capabilities.streaming) {
      throw new CloudError(`OpenAI model "${requestedModel ?? ""}" has no verified streaming support.`, "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    this.assertRequestOptions(request);

    return createStream(
      this.id,
      knownModel.modelId,
      async (signal) => {
        const apiKey = await resolveCredential(this.config, this.credentialResolver);
        const remoteModel = await this.getRemoteModel(
          apiKey,
          knownModel.modelId,
          signal,
        );
        this.assertRemoteModelAvailable(remoteModel, knownModel.modelId);
        try {
          return await this.http.raw({
            url: `${this.baseUrl()}/responses`,
            method: "POST",
            headers: {
              ...createAuthorizationHeaders(apiKey, this.config.headers),
              Accept: "text/event-stream",
              "Content-Type": "application/json",
            },
            body: JSON.stringify(this.createBody(request, knownModel.modelId, true)),
            signal,
            timeoutMs: options.timeoutMs ?? this.config.timeoutMs,
          });
        } catch (error) {
          throw sanitizeProviderError(error, this.id, knownModel.modelId);
        }
      },
      (payload, sequence) => this.parseStreamEvent(payload, sequence, knownModel.modelId),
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
    return this.discoverModelsWithCredential(apiKey, signal);
  }

  public async discoverModelsWithCredential(apiKey: string, signal?: AbortSignal) {
    return this.modelCache.get(apiKey, async () => {
      try {
        return await discoverOpenAICompatibleModels({
          baseUrl: this.baseUrl(),
          apiKey,
          http: this.http,
          timeoutMs: this.config.timeoutMs,
          headers: this.config.headers,
          signal,
        });
      } catch (error) {
        throw sanitizeProviderError(error, this.id);
      }
    });
  }

  private async getAccountModels(
    apiKey: string,
    signal?: AbortSignal,
    refresh = false,
  ) {
    if (refresh) this.modelCache.clear();
    return this.discoverModelsWithCredential(apiKey, signal);
  }

  private resolveSupportedModel(modelId: string | undefined): CloudModel {
    const model = this.models.find(
      (candidate) => candidate.modelId === modelId || candidate.id === modelId,
    );
    if (!model) {
      throw new CloudError(
        `VEYRA has no reviewed compatibility mapping for OpenAI model "${modelId ?? ""}". Refresh later or choose a verified model.`,
        "MODEL_UNSUPPORTED",
        { retryable: false, providerId: this.id },
      );
    }
    return resolveModel(this.models, model.modelId);
  }

  private async getRemoteModel(
    apiKey: string,
    modelId: string,
    signal?: AbortSignal,
  ): Promise<OpenAIModelDetails> {
    try {
      return await this.http.json<OpenAIModelDetails>({
        url: `${this.baseUrl()}/models/${encodeURIComponent(modelId)}`,
        method: "GET",
        headers: createAuthorizationHeaders(apiKey, this.config.headers),
        signal,
        timeoutMs: Math.min(this.config.timeoutMs, 10_000),
      });
    } catch (error) {
      throw sanitizeProviderError(error, this.id, modelId);
    }
  }

  private assertRemoteModelAvailable(
    remoteModel: OpenAIModelDetails,
    requestedModel: string,
  ): void {
    if (remoteModel.id !== requestedModel) {
      throw new CloudError(
        `OpenAI did not confirm the selected model "${requestedModel}". Refresh models and choose an available model.`,
        "MODEL_NOT_FOUND",
        { retryable: false, providerId: this.id },
      );
    }
    if (remoteModel.shutdown_date) {
      const shutdownAt = Date.parse(remoteModel.shutdown_date);
      if (Number.isFinite(shutdownAt) && shutdownAt <= Date.now()) {
        throw this.retiredModelError(requestedModel);
      }
    }
  }

  private assertRequestOptions(request: OpenAITextRequest): void {
    if (request.options?.tools?.length) {
      throw new CloudError("Tool calling is not exposed by VEYRA's OpenAI adapter yet.", "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    if (request.options?.stopSequences?.length) {
      throw new CloudError("Stop sequences are not supported by the OpenAI Responses adapter.", "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
    if (request.messages.some((message) => message.role === "tool")) {
      throw new CloudError("OpenAI tool-result messages are not supported by this adapter.", "UNSUPPORTED", {
        retryable: false,
        providerId: this.id,
      });
    }
  }

  private createBody(
    request: OpenAITextRequest,
    modelId: string,
    stream: boolean,
  ): Record<string, unknown> {
    const options = request.options;
    return {
      model: modelId,
      input: this.toInput(request.messages),
      stream,
      ...(options?.maxOutputTokens !== undefined
        ? { max_output_tokens: options.maxOutputTokens }
        : {}),
      ...(options?.responseFormat === "json"
        ? { text: { format: { type: "json_object" } } }
        : {}),
    };
  }

  private toInput(messages: readonly CloudMessage[]): readonly Record<string, unknown>[] {
    return messages.map((message) => {
      if (message.role === "tool") {
        throw new CloudError("OpenAI tool-result messages are not supported by this adapter.", "UNSUPPORTED", {
          retryable: false,
          providerId: this.id,
        });
      }
      return {
        role: message.role,
        content:
          typeof message.content === "string"
            ? message.content
            : message.content.map((part) =>
                part.type === "text"
                  ? { type: "input_text", text: part.text }
                  : {
                      type: "input_image",
                      image_url:
                        part.source.type === "url"
                          ? part.source.url
                          : `data:${part.source.mediaType};base64,${part.source.data}`,
                    },
              ),
      };
    });
  }

  private extractOutputText(response: OpenAIResponse): string | undefined {
    if (typeof response.output_text === "string") return response.output_text;
    const text = response.output
      ?.flatMap((item) => item.content ?? [])
      .flatMap((part) =>
        part.type === "output_text" && typeof part.text === "string"
          ? [part.text]
          : part.type === "refusal" && typeof part.refusal === "string"
            ? [part.refusal]
            : [],
      )
      .join("");
    return text || undefined;
  }

  private parseStreamEvent(
    payload: unknown,
    sequence: number,
    model: string,
  ) {
    if (typeof payload !== "object" || payload === null) return null;
    const event = payload as OpenAIStreamEvent;
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      return {
        type: "text_delta" as const,
        data: { text: event.delta },
        sequence,
        providerId: this.id,
        model,
        timestamp: Date.now(),
      };
    }
    if (event.type === "response.completed") {
      return {
        type: "done" as const,
        data: event.response,
        sequence,
        providerId: this.id,
        model,
        timestamp: Date.now(),
      };
    }
    if (event.type === "response.failed" || event.type === "error") {
      return {
        type: "error" as const,
        data: event.error ?? event,
        sequence,
        providerId: this.id,
        model,
        timestamp: Date.now(),
      };
    }
    return null;
  }

  private retiredModelError(modelId: string): CloudError {
    return new CloudError(
      `OpenAI model "${modelId}" is retired. Refresh the model list and select an available model; VEYRA will not switch models automatically.`,
      "MODEL_UNSUPPORTED",
      { retryable: false, providerId: this.id },
    );
  }

  private baseUrl(): string {
    return this.config.baseUrl.replace(/\/+$/, "") || "https://api.openai.com/v1";
  }
}

interface OpenAIResponse {
  readonly id?: string;
  readonly status?: string;
  readonly output_text?: string;
  readonly output?: readonly {
    readonly content?: readonly {
      readonly type?: string;
      readonly text?: unknown;
      readonly refusal?: unknown;
    }[];
  }[];
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
  };
}

interface OpenAIModelDetails {
  readonly id?: string;
  readonly shutdown_date?: string | null;
}

interface OpenAIStreamEvent {
  readonly type?: string;
  readonly delta?: string;
  readonly response?: unknown;
  readonly error?: unknown;
}
