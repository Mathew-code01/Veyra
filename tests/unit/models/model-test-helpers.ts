import { createHash } from "node:crypto";
import type { ModelArtifact, ModelDefinition } from "../../../core/models/ModelRegistry";

export function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function makeArtifact(
  id: string,
  filename: string,
  data: Buffer,
  role: ModelArtifact["role"] = "model",
  url = `https://models.example.test/${filename}`,
): ModelArtifact {
  return {
    id,
    url,
    filename,
    sizeBytes: data.length,
    sha256: sha256(data),
    role,
  };
}

export function makeModel(
  artifacts: readonly ModelArtifact[],
  overrides: Partial<ModelDefinition> = {},
): ModelDefinition {
  return {
    id: "test-model",
    displayName: "Test Model",
    family: "test-family",
    modality: "llm",
    runtime: "llama_cpp",
    availability: "available",
    quantization: "q4",
    requirements: {
      minimumRamBytes: 1,
      recommendedRamBytes: 2,
      minimumVramBytes: 0,
      recommendedVramBytes: 0,
      minimumCpuCores: 1,
      recommendedCpuCores: 2,
      estimatedDiskBytes: artifacts.reduce(
        (total, artifact) => total + artifact.sizeBytes,
        0,
      ),
    },
    performance: {
      latencyClass: "balanced",
      qualityClass: "good",
      streaming: true,
      batchProcessing: false,
      gpuPreferred: false,
    },
    capabilities: {},
    license: {
      name: "test-license",
      commercialUse: true,
      redistributionAllowed: false,
      attributionRequired: false,
    },
    package: {
      artifacts,
      requiredArtifactIds: artifacts.map((artifact) => artifact.id),
    },
    supportedHardwareTiers: ["standard"],
    tags: [],
    priority: 1,
    enabledByDefault: true,
    ...overrides,
  };
}

export function fullResponse(
  data: Buffer,
  url = "https://models.example.test/model.bin",
): Response {
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      "content-length": String(data.length),
      "content-type": "application/octet-stream",
    },
  });
}

export function partialResponse(
  data: Buffer,
  rangeStart: number,
  total: number,
): Response {
  const remaining = data.subarray(rangeStart);
  return new Response(new Uint8Array(remaining), {
    status: 206,
    headers: {
      "content-length": String(remaining.length),
      "content-range": `bytes ${rangeStart}-${total - 1}/${total}`,
    },
  });
}
