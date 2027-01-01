import type { CloudModel } from "../../CloudModel";
import { createCloudCapabilities } from "../../CloudCapabilities";

export const OPENAI_MODELS: readonly CloudModel[] = Object.freeze([
  {
    id: "gpt-6.3-astra",
    providerId: "openai",
    modelId: "gpt-6.3-astra",
    displayName: "GPT-6.3 Astra",
    modalities: ["text", "vision", "multimodal"],
    tasks: ["text_generation", "vision"],
    capabilities: createCloudCapabilities({
      textGeneration: true,
      streaming: true,
      vision: true,
      structuredOutput: true,
    }),
    contextWindow: 1_050_000,
    maxOutputTokens: 128_000,
    production: true,
    limitations: [
      "Uses provider-default sampling; temperature and top-p overrides are not sent.",
      "Function calling is not exposed by VEYRA's adapter.",
    ],
  },
  {
    id: "gpt-6.2-sol",
    providerId: "openai",
    modelId: "gpt-6.2-sol",
    displayName: "GPT-6.2 Sol",
    modalities: ["text", "vision", "multimodal"],
    tasks: ["text_generation", "vision"],
    capabilities: createCloudCapabilities({
      textGeneration: true,
      streaming: true,
      vision: true,
      structuredOutput: true,
    }),
    contextWindow: 1_050_000,
    maxOutputTokens: 128_000,
    production: true,
    limitations: [
      "Uses provider-default sampling; temperature and top-p overrides are not sent.",
      "Function calling is not exposed by VEYRA's adapter.",
    ],
  },
  {
    id: "gpt-6.1-terra",
    providerId: "openai",
    modelId: "gpt-6.1-terra",
    displayName: "GPT-6.1 Terra",
    modalities: ["text", "vision", "multimodal"],
    tasks: ["text_generation", "vision"],
    capabilities: createCloudCapabilities({
      textGeneration: true,
      streaming: true,
      vision: true,
      structuredOutput: true,
    }),
    contextWindow: 1_050_000,
    maxOutputTokens: 128_000,
    production: true,
    limitations: [
      "Uses provider-default sampling; temperature and top-p overrides are not sent.",
      "Function calling is not exposed by VEYRA's adapter.",
    ],
  },
  {
    id: "gpt-6-luna",
    providerId: "openai",
    modelId: "gpt-6-luna",
    displayName: "GPT-6 Luna",
    modalities: ["text", "vision", "multimodal"],
    tasks: ["text_generation", "vision"],
    capabilities: createCloudCapabilities({
      textGeneration: true,
      streaming: true,
      vision: true,
      structuredOutput: true,
    }),
    contextWindow: 1_050_000,
    maxOutputTokens: 128_000,
    production: true,
    limitations: [
      "Uses provider-default sampling; temperature and top-p overrides are not sent.",
      "Function calling is not exposed by VEYRA's adapter.",
    ],
  },
]);
