import { describe, expect, it, vi } from "vitest";

import { CloudHttpClient } from "../../../core/cloud/CloudHttpClient";
import { CloudError } from "../../../core/cloud/contracts/CloudError";
import { sanitizeProviderError } from "../../../core/cloud/CloudProviderSupport";
import type { CloudCredentialResolver } from "../../../core/cloud/CloudCredential";
import { AnthropicProvider } from "../../../core/cloud/providers/Anthropic/AnthropicProvider";
import { CerebrasProvider } from "../../../core/cloud/providers/Cerebras/CerebrasProvider";
import { GroqProvider } from "../../../core/cloud/providers/Groq/GroqProvider";
import { OpenAIProvider } from "../../../core/cloud/providers/OpenAI/OpenAIProvider";
import { createDefaultCloudProviders } from "../../../core/cloud/registry/defaultCloudProviders";
import type { CloudProviderConfig } from "../../../core/cloud/CloudProviderConfig";

const resolver: CloudCredentialResolver = {
  resolve: vi.fn().mockResolvedValue("provider-test-key"),
};

function providerConfig(
  id: "anthropic" | "openai" | "cerebras" | "groq",
  baseUrl: string,
  model: string,
): CloudProviderConfig {
  return {
    id,
    name: id,
    baseUrl,
    enabled: true,
    timeoutMs: 5_000,
    maxRetries: 0,
    defaultModels: { text_generation: model },
    credential: {
      id: `${id}-test`,
      providerId: id,
      kind: "api_key",
      source: "os_keychain",
      reference: `${id}-test`,
      enabled: true,
    },
  };
}

describe("provider-specific OpenAI and Anthropic adapters", () => {
  it("does not advertise tool calling until provider results are supported", async () => {
    const providers = createDefaultCloudProviders({ allowUnconfigured: true });
    expect(providers.every((provider) => !provider.capabilities.toolCalling)).toBe(true);
    expect(
      providers.every((provider) =>
        provider.models.every((model) => !model.capabilities.toolCalling),
      ),
    ).toBe(true);

    const request = {
      type: "text_generation" as const,
      messages: [{ role: "user" as const, content: "Use the requested tool." }],
      options: { tools: [{ name: "lookup" }] },
    };
    const cerebras = new CerebrasProvider(
      providerConfig("cerebras", "https://api.cerebras.ai/v1", "gpt-oss-120b"),
      { credentialResolver: resolver },
    );
    const groq = new GroqProvider(
      providerConfig("groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b"),
      { credentialResolver: resolver },
    );

    await expect(cerebras.execute(request)).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(groq.execute(request)).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });

  it("redacts provider error bodies and makes billing restrictions non-retryable", () => {
    const error = sanitizeProviderError(
      new CloudError("billing quota restricted for key provider-test-key", "RATE_LIMITED", {
        statusCode: 429,
      }),
      "openai",
    );

    expect(error).toMatchObject({
      code: "QUOTA_EXCEEDED",
      retryable: false,
      providerId: "openai",
    });
    expect(error.message).not.toContain("provider-test-key");
  });

  it("discovers Anthropic model capabilities and sends Messages API requests", async () => {
    const http = {
      json: vi.fn()
        .mockResolvedValueOnce({
          id: "claude-account-model",
          display_name: "Claude Account Model",
          lifecycle: "active",
          max_input_tokens: 160_000,
          max_tokens: 8_000,
          capabilities: {
            image_input: { supported: true },
            structured_outputs: { supported: true },
          },
        })
        .mockResolvedValueOnce({
          id: "msg_test",
          model: "claude-account-model",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "Hello from Claude" }],
          usage: { input_tokens: 12, output_tokens: 5 },
        })
        .mockResolvedValueOnce({
          data: [
            {
              id: "claude-account-model",
              display_name: "Claude Account Model",
              lifecycle: "active",
              max_input_tokens: 160_000,
              max_tokens: 8_000,
              capabilities: {
                image_input: { supported: true },
                structured_outputs: { supported: true },
              },
            },
          ],
          has_more: false,
        }),
    } as unknown as CloudHttpClient;
    const provider = new AnthropicProvider(
      providerConfig(
        "anthropic",
        "https://api.anthropic.com/v1",
        "claude-account-model",
      ),
      { http, credentialResolver: resolver },
    );

    const response = await provider.execute({
      type: "text_generation",
      messages: [
        { role: "system", content: "Be concise." },
        { role: "user", content: "Hello" },
      ],
      options: { maxOutputTokens: 12_000 },
    });

    expect(response).toMatchObject({
      providerId: "anthropic",
      model: "claude-account-model",
      text: "Hello from Claude",
      usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17 },
    });
    expect(http.json).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        url: "https://api.anthropic.com/v1/models/claude-account-model",
        headers: expect.objectContaining({
          "x-api-key": "provider-test-key",
          "anthropic-version": "2023-06-01",
        }),
      }),
    );
    expect(http.json).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        url: "https://api.anthropic.com/v1/messages",
        body: expect.objectContaining({
          model: "claude-account-model",
          system: "Be concise.",
          max_tokens: 8_000,
          messages: [{ role: "user", content: "Hello" }],
        }),
      }),
    );
    await provider.discoverModels();
    expect(
      provider.models.find((model) => model.modelId === "claude-account-model")
        ?.capabilities.vision,
    ).toBe(true);
  });

  it("refuses retired Anthropic models before making a generation request", async () => {
    const http = {
      json: vi.fn().mockResolvedValue({
        id: "claude-retired",
        lifecycle: "retired",
        max_input_tokens: 100_000,
        max_tokens: 4_000,
      }),
    } as unknown as CloudHttpClient;
    const provider = new AnthropicProvider(
      providerConfig("anthropic", "https://api.anthropic.com/v1", "claude-retired"),
      { http, credentialResolver: resolver },
    );

    await expect(
      provider.execute({
        type: "text_generation",
        model: "claude-retired",
        messages: [{ role: "user", content: "Hello" }],
      }),
    ).rejects.toMatchObject({ code: "MODEL_UNSUPPORTED", retryable: false });
    expect(http.json).toHaveBeenCalledTimes(1);
  });

  it("parses Anthropic text deltas and completion events", async () => {
    const http = {
      json: vi.fn().mockResolvedValue({
        id: "claude-stream-model",
        lifecycle: "active",
        max_input_tokens: 100_000,
        max_tokens: 8_000,
        capabilities: { image_input: { supported: false } },
      }),
      raw: vi.fn().mockResolvedValue(
        new Response(
          [
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}',
            "",
            'data: {"type":"message_stop"}',
            "",
          ].join("\n"),
          { headers: { "content-type": "text/event-stream" } },
        ),
      ),
    } as unknown as CloudHttpClient;
    const provider = new AnthropicProvider(
      providerConfig(
        "anthropic",
        "https://api.anthropic.com/v1",
        "claude-stream-model",
      ),
      { http, credentialResolver: resolver },
    );

    const events = [];
    for await (const event of provider.stream({
      type: "text_generation",
      model: "claude-stream-model",
      messages: [{ role: "user", content: "Hello" }],
    })) {
      events.push(event);
    }

    expect(events.map((event) => event.type)).toEqual(["text_delta", "done"]);
    expect(events[0].data).toEqual({ text: "Hello" });
    expect(http.raw).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.anthropic.com/v1/messages",
        body: expect.stringContaining('"stream":true'),
      }),
    );
  });

  it("uses OpenAI Responses API and rejects models without a reviewed compatibility mapping", async () => {
    const http = {
      json: vi.fn(async (request: { url: string }) =>
        request.url.includes("/models/")
          ? { id: "gpt-6-luna", owned_by: "openai", shutdown_date: null }
          : {
              id: "resp_test",
              status: "completed",
              output_text: "Interview answer",
              usage: { input_tokens: 20, output_tokens: 7 },
            },
      ),
    } as unknown as CloudHttpClient;
    const provider = new OpenAIProvider(
      providerConfig("openai", "https://api.openai.com/v1", "gpt-6-luna"),
      { http, credentialResolver: resolver },
    );

    await expect(
      provider.execute({
        type: "text_generation",
        model: "account-custom-model",
        messages: [{ role: "user", content: "Hello" }],
      }),
    ).rejects.toMatchObject({ code: "MODEL_UNSUPPORTED", retryable: false });

    const response = await provider.execute({
      type: "text_generation",
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "Help me prepare." }],
      options: { maxOutputTokens: 128 },
    });
    expect(response).toMatchObject({
      providerId: "openai",
      model: "gpt-6-luna",
      text: "Interview answer",
      usage: { inputTokens: 20, outputTokens: 7, totalTokens: 27 },
    });
    expect(http.json).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.openai.com/v1/responses",
        body: expect.objectContaining({
          model: "gpt-6-luna",
          max_output_tokens: 128,
          input: [{ role: "user", content: "Help me prepare." }],
        }),
      }),
    );
  });

  it("parses OpenAI Responses streaming text and completion events", async () => {
    const http = {
      json: vi.fn().mockResolvedValue({
        id: "gpt-6-luna",
        shutdown_date: null,
      }),
      raw: vi.fn().mockResolvedValue(
        new Response(
          [
            'data: {"type":"response.output_text.delta","delta":"Ready"}',
            "",
            'data: {"type":"response.completed","response":{"status":"completed"}}',
            "",
          ].join("\n"),
          { headers: { "content-type": "text/event-stream" } },
        ),
      ),
    } as unknown as CloudHttpClient;
    const provider = new OpenAIProvider(
      providerConfig("openai", "https://api.openai.com/v1", "gpt-6-luna"),
      { http, credentialResolver: resolver },
    );

    const events = [];
    for await (const event of provider.stream({
      type: "text_generation",
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "Prepare me." }],
    })) {
      events.push(event);
    }

    expect(events.map((event) => event.type)).toEqual(["text_delta", "done"]);
    expect(events[0].data).toEqual({ text: "Ready" });
    expect(http.raw).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.openai.com/v1/responses",
        body: expect.stringContaining('"stream":true'),
      }),
    );
  });
});
