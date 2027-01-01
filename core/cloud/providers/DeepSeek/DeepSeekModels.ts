import type { CloudModel } from "../../CloudModel";
import { createCloudCapabilities } from "../../CloudCapabilities";

export const DEEPSEEK_MODELS: readonly CloudModel[] = Object.freeze([
  {
    id: "deepseek-flash",
    providerId: "deepseek",
    modelId: "deepseek-flash",
    displayName: "DeepSeek Flash",
    modalities: ["text", "vision", "multimodal"],
    tasks: ["text_generation", "vision"],
    capabilities: createCloudCapabilities({
      textGeneration: true,
      streaming: true,
      vision: true,
      structuredOutput: true,
      toolCalling: false,
    }),
    contextWindow: 1_000_000,
    maxOutputTokens: 393_216,
    production: true,
    metadata: { dynamicCatalogue: true },
  },
  {
    id: "deepseek-v4-pro",
    providerId: "deepseek",
    modelId: "deepseek-v4-pro",
    displayName: "DeepSeek V4 Pro",
    modalities: ["text"],
    tasks: ["text_generation"],
    capabilities: createCloudCapabilities({
      textGeneration: true,
      streaming: true,
      structuredOutput: true,
      toolCalling: false,
    }),
    contextWindow: 1_000_000,
    maxOutputTokens: 393_216,
    production: true,
    metadata: { dynamicCatalogue: true },
  },
]);
