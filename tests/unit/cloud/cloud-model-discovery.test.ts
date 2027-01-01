import { describe, expect, it, vi } from "vitest";

import { CloudHttpClient } from "../../../core/cloud/CloudHttpClient";
import {
  discoverGeminiModels,
  discoverOpenAICompatibleModels,
} from "../../../core/cloud/CloudProviderSupport";

describe("provider model discovery", () => {
  it("parses account-visible OpenAI-compatible model IDs without inferring capabilities", async () => {
    const http = {
      json: vi.fn().mockResolvedValue({
        data: [
          { id: "known-chat-model", owned_by: "account" },
          { id: "new-model", display_name: "New model" },
          { object: "model" },
        ],
      }),
    } as unknown as CloudHttpClient;

    const models = await discoverOpenAICompatibleModels({
      baseUrl: "https://api.example/v1/",
      apiKey: "test-secret",
      http,
      timeoutMs: 30_000,
    });

    expect(models).toEqual([
      { modelId: "known-chat-model", displayName: "known-chat-model" },
      { modelId: "new-model", displayName: "New model" },
    ]);
    expect(http.json).toHaveBeenCalledWith(expect.objectContaining({
      url: "https://api.example/v1/models",
      headers: expect.objectContaining({ Authorization: "Bearer test-secret" }),
      timeoutMs: 10_000,
    }));
  });

  it("only lists Gemini models that support content generation", async () => {
    const http = {
      json: vi.fn().mockResolvedValue({
        models: [
          {
            name: "models/gemini-test",
            displayName: "Gemini test",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/embed-test",
            supportedGenerationMethods: ["embedContent"],
          },
        ],
      }),
    } as unknown as CloudHttpClient;

    const models = await discoverGeminiModels({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "test-secret",
      http,
      timeoutMs: 30_000,
    });

    expect(models).toEqual([
      { modelId: "gemini-test", displayName: "Gemini test" },
    ]);
    expect(http.json).toHaveBeenCalledWith(expect.objectContaining({
      headers: expect.objectContaining({ "x-goog-api-key": "test-secret" }),
    }));
  });
});
