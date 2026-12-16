import { promises as fs } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiskSpaceGuard } from "../../../core/models/installation/DiskSpaceGuard";
import { MemoryPressureGuard } from "../../../core/models/installation/MemoryPressureGuard";
import { ModelDownloadQueue } from "../../../core/models/installation/ModelDownloadQueue";
import { ModelInstallationManager } from "../../../core/models/installation/ModelInstallationManager";
import { ModelOperationLock } from "../../../core/models/installation/ModelOperationLock";
import { ModelDownloader } from "../../../core/models/ModelDownloader";
import { ModelPackageDownloader } from "../../../core/models/ModelPackageDownloader";
import type { ModelDefinition } from "../../../core/models/ModelRegistry";
import { ModelPaths } from "../../../core/models/storage/ModelPaths";
import { ModelRecoveryService } from "../../../core/models/storage/ModelRecoveryService";
import { ModelStorage } from "../../../core/models/storage/ModelStorage";
import { sha256 } from "./model-test-helpers";

const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "veyra-install-"));
  temporaryDirectories.push(directory);
  return directory;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function responseFor(data: Buffer, status = 200): Response {
  return new Response(new Uint8Array(data), {
    status,
    headers: { "content-length": String(data.length) },
  });
}

function modelWithData(
  data: Buffer,
  overrides: Partial<ModelDefinition> = {},
): ModelDefinition {
  const artifact = {
    id: "model",
    url: "https://models.example.test/model.bin",
    filename: "model.bin",
    sizeBytes: data.length,
    sha256: sha256(data),
    role: "model" as const,
  };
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
      estimatedDiskBytes: data.length,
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
      artifacts: [artifact],
      requiredArtifactIds: ["model"],
    },
    supportedHardwareTiers: ["standard"],
    tags: [],
    priority: 1,
    enabledByDefault: true,
    ...overrides,
  };
}

function createHarness(
  directory: string,
  options: {
    diskSafetyBufferBytes?: number;
    memoryReserveBytes?: number;
  } = {},
) {
  const paths = new ModelPaths({ applicationDataDirectory: directory });
  const storage = new ModelStorage({ paths });
  const downloader = new ModelDownloader();
  const packageDownloader = new ModelPackageDownloader(downloader);
  const queue = new ModelDownloadQueue({
    stateFilePath: paths.getDownloadQueueStatePath(),
    modelResolver: () => undefined,
    downloader,
  });
  const manager = new ModelInstallationManager({
    queue,
    storage,
    packageDownloader,
    diskSpaceGuard: new DiskSpaceGuard({
      safetyBufferBytes: options.diskSafetyBufferBytes ?? 0,
    }),
    memoryPressureGuard: new MemoryPressureGuard({
      safetyReservePercent: 0,
      additionalSafetyReserveBytes: options.memoryReserveBytes ?? 0,
    }),
    downloadSafetyBufferBytes: 0,
  });
  const recovery = new ModelRecoveryService({ storage, paths });
  return { paths, storage, downloader, packageDownloader, queue, manager, recovery };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

const DATA = Buffer.from("verified-model-bytes");

describe("ModelInstallationManager", () => {
  it("installs a model, persists a verified manifest, and reports progress", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    const phases: string[] = [];

    const result = await harness.manager.installModel(model, {
      onProgress: (progress) => phases.push(progress.phase),
      onPackageProgress: (progress) => phases.push(`package:${progress.phase}`),
    });

    expect(result.alreadyInstalled).toBe(false);
    expect(result.manifest.modelId).toBe("test-model");
    expect(result.storedModel.manifestPath).toBe(
      harness.paths.getManifestPath("llm", "test-model"),
    );
    expect(phases).toContain("completed");
    const stored = await harness.storage.getStoredModel(model);
    expect(stored).not.toBeNull();
    expect(await fs.readFile(stored!.artifactPath)).toEqual(DATA);
  });

  it("does not download again when the installed model is already valid", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));

    await harness.manager.installModel(model);
    fetchMock.mockClear();

    const second = await harness.manager.installModel(model);
    expect(second.alreadyInstalled).toBe(true);
    expect(second.download.attempts).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to install when disk space is insufficient and makes no request", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory, {
      diskSafetyBufferBytes: 10 ** 15,
    });
    const model = modelWithData(DATA);

    const prepared = await harness.manager.prepareModel(
      model,
      harness.storage.getModelDirectory(model),
    );
    expect(prepared.canDownload).toBe(false);
    expect(prepared.canLoadNow).toBe(false);
    expect(prepared.warnings.join(" ")).toMatch(/insufficient disk space/i);

    await expect(harness.manager.installModel(model)).rejects.toThrow(
      /insufficient disk space/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await exists(harness.paths.getManifestPath("llm", "test-model"))).toBe(
      false,
    );
  });

  it("installs despite low memory but reports that the model cannot load now", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory, {
      memoryReserveBytes: Number.MAX_SAFE_INTEGER,
    });
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));

    const prepared = await harness.manager.prepareModel(
      model,
      harness.storage.getModelDirectory(model),
    );
    expect(prepared.canDownload).toBe(true);
    expect(prepared.memorySafe).toBe(false);
    expect(prepared.canLoadNow).toBe(false);

    const result = await harness.manager.installModel(model);
    expect(result.alreadyInstalled).toBe(false);
    expect(result.memorySafeAtInstall).toBe(false);
    expect(result.memoryWarnings.length).toBeGreaterThan(0);
    expect(await harness.storage.getStoredModel(model)).not.toBeNull();
  });

  it("keeps the working installation intact when replacing it fails", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const versionA = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(versionA);

    const artifactPath = harness.paths.getArtifactPath(
      "llm",
      "test-model",
      "model.bin",
    );
    const replacementBytes = Buffer.from("replacement-v2-bytes");
    const versionB = modelWithData(replacementBytes);
    fetchMock.mockResolvedValue(new Response("missing", { status: 404 }));

    await expect(harness.manager.installModel(versionB)).rejects.toMatchObject({
      code: "HTTP_PERMANENT_FAILURE",
    });

    expect(await fs.readFile(artifactPath)).toEqual(DATA);
    const stored = await harness.storage.getStoredModel(versionA);
    expect(stored).not.toBeNull();
    expect(await exists(`${artifactPath}.part`)).toBe(false);
  });

  it("rejects a model that is not currently available", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA, { availability: "planned" });

    await expect(harness.manager.installModel(model)).rejects.toThrow(
      /not currently available/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ModelStorage and recovery", () => {
  it("reports an installed model as invalid once an artifact is modified", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);

    const artifactPath = harness.paths.getArtifactPath("llm", "test-model", "model.bin");
    await fs.writeFile(artifactPath, Buffer.from("tampered-model-bytes!"));

    expect(await harness.storage.getStoredModel(model)).toBeNull();
  });

  it("marks a verified-manifest installation corrupt, preserving the old manifest", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);

    const artifactPath = harness.paths.getArtifactPath("llm", "test-model", "model.bin");
    const manifestPath = harness.paths.getManifestPath("llm", "test-model");
    const originalManifest = await fs.readFile(manifestPath, "utf8");
    await fs.writeFile(artifactPath, Buffer.from("tampered-model-bytes!"));

    const result = await harness.recovery.recover(model);
    expect(result.status).toBe("corrupt");
    expect(await exists(manifestPath)).toBe(false);
    const files = await fs.readdir(path.dirname(manifestPath));
    const preserved = files.find((file) =>
      file.startsWith("manifest.corrupt."),
    );
    expect(preserved).toBeDefined();
    expect(
      await fs.readFile(path.join(path.dirname(manifestPath), preserved!), "utf8"),
    ).toBe(originalManifest);
  });

  it("adopts a complete, cryptographically verified package that lost its manifest", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);
    const manifestPath = harness.paths.getManifestPath("llm", "test-model");
    await fs.rm(manifestPath);

    const result = await harness.recovery.recover(model);

    expect(result.status).toBe("recovered");
    expect(await harness.storage.getStoredModel(model)).not.toBeNull();
  });

  it("does not adopt an unverified package when its manifest is gone", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);
    const manifestPath = harness.paths.getManifestPath("llm", "test-model");
    const artifactPath = harness.paths.getArtifactPath("llm", "test-model", "model.bin");
    await fs.rm(manifestPath);
    await fs.writeFile(artifactPath, Buffer.from("tampered-model-bytes!"));

    const result = await harness.recovery.recover(model);

    expect(result.status).toBe("untracked");
    expect(await harness.storage.getStoredModel(model)).toBeNull();
  });

  it("preserves partial downloads for resume and reports them as partial", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);

    const manifestPath = harness.paths.getManifestPath("llm", "test-model");
    const artifactPath = harness.paths.getArtifactPath("llm", "test-model", "model.bin");
    const partialPath = harness.paths.getPartialArtifactPath("llm", "test-model", "model.bin");
    await fs.rm(manifestPath);
    await fs.rename(artifactPath, partialPath);

    const result = await harness.recovery.recover(model);

    expect(result.status).toBe("partial");
    expect(await exists(partialPath)).toBe(true);
  });

  it("restores a verified .bak artifact left by an interrupted atomic swap", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);

    const artifactPath = harness.paths.getArtifactPath("llm", "test-model", "model.bin");
    await fs.rename(artifactPath, `${artifactPath}.bak`);

    const result = await harness.recovery.recover(model);

    expect(result.status).toBe("healthy");
    expect(await fs.readFile(artifactPath)).toEqual(DATA);
    expect(await exists(`${artifactPath}.bak`)).toBe(false);
  });

  it("never adopts a .bak artifact that fails verification", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);

    const artifactPath = harness.paths.getArtifactPath("llm", "test-model", "model.bin");
    const backupPath = `${artifactPath}.bak`;
    await fs.writeFile(backupPath, Buffer.from("tampered-model-bytes!"));
    await fs.rm(artifactPath);

    const result = await harness.recovery.recover(model);

    expect(result.status).toBe("corrupt");
    expect(await exists(artifactPath)).toBe(false);
    expect(await exists(backupPath)).toBe(true);
  });

  it("recovers a complete package even when the manifest names another model", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);
    fetchMock.mockResolvedValue(responseFor(DATA));
    await harness.manager.installModel(model);

    const manifestPath = harness.paths.getManifestPath("llm", "test-model");
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    manifest.modelId = "another-model";
    await fs.writeFile(manifestPath, JSON.stringify(manifest));

    expect(await harness.storage.getStoredModel(model)).toBeNull();
    const result = await harness.recovery.recover(model);
    expect(result.status).toBe("recovered");
    expect(await harness.storage.getStoredModel(model)).not.toBeNull();
  });

  it("rejects registering a package download whose model id does not match", async () => {
    const directory = await createTemporaryDirectory();
    const harness = createHarness(directory);
    const model = modelWithData(DATA);

    await expect(
      harness.storage.registerInstalledPackage(model, {
        modelId: "different-model",
        artifacts: [],
        primaryArtifact: {} as never,
        totalBytesDownloaded: 0,
        totalBytesExpected: 0,
        resumed: false,
        attempts: 0,
      }),
    ).rejects.toThrow(/does not match/i);
  });
});

describe("storage guards", () => {
  it("DiskSpaceGuard accounts for the safety buffer and rejects invalid input", async () => {
    const directory = await createTemporaryDirectory();
    const guard = new DiskSpaceGuard({ safetyBufferBytes: 1024 });

    const small = await guard.check(directory, 1);
    expect(small.sufficient).toBe(true);
    expect(small.requiredBytes).toBe(1025);
    expect(small.shortfallBytes).toBe(0);

    const huge = await guard.check(directory, 10 ** 15);
    expect(huge.sufficient).toBe(false);
    expect(huge.shortfallBytes).toBe(huge.requiredBytes - huge.freeBytes);
    await expect(guard.check(directory, -1)).rejects.toThrow(/non-negative/i);
    await expect(guard.assertSufficient(directory, 10 ** 15)).rejects.toThrow(
      /Insufficient disk space/i,
    );
  });

  it("MemoryPressureGuard reserves a percentage of total RAM and reports shortfalls", () => {
    const generous = new MemoryPressureGuard({
      safetyReservePercent: 0,
      additionalSafetyReserveBytes: 0,
    });
    expect(generous.inspectModel(modelWithData(DATA)).safe).toBe(true);

    const tight = new MemoryPressureGuard({
      safetyReservePercent: 0,
      additionalSafetyReserveBytes: Number.MAX_SAFE_INTEGER,
    });
    const result = tight.inspectModel(modelWithData(DATA));
    expect(result.safe).toBe(false);
    expect(result.shortfallBytes).toBe(1);
    expect(result.effectiveAvailableBytes).toBe(0);
    expect(() => generous.inspect(-5)).toThrow(/non-negative/i);
  });
});

describe("ModelOperationLock", () => {
  it("creates a lock with process metadata and blocks concurrent holders", async () => {
    const directory = await createTemporaryDirectory();
    const lockPath = path.join(directory, ".operation.lock");
    const lock = new ModelOperationLock({ lockPath });

    await lock.acquire("install");
    const metadata = JSON.parse(await fs.readFile(lockPath, "utf8"));
    expect(metadata).toMatchObject({ pid: process.pid, operation: "install" });
    await expect(lock.acquire("again")).rejects.toThrow(/already held/i);

    const second = new ModelOperationLock({ lockPath });
    await expect(second.acquire("install")).rejects.toThrow(
      /currently active under process/i,
    );

    await lock.release();
    expect(await exists(lockPath)).toBe(false);
  });

  it("releases the lock when the guarded callback throws", async () => {
    const directory = await createTemporaryDirectory();
    const lockPath = path.join(directory, ".operation.lock");
    const lock = new ModelOperationLock({ lockPath });

    await expect(
      lock.withLock("install", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await exists(lockPath)).toBe(false);
  });

  it("reclaims a stale lock whose metadata is old and unreadable", async () => {
    const directory = await createTemporaryDirectory();
    const lockPath = path.join(directory, ".operation.lock");
    await fs.writeFile(lockPath, "{not json");
    const old = new Date(Date.now() - 60 * 60_000);
    await fs.utimes(lockPath, old, old);

    const lock = new ModelOperationLock({ lockPath, staleAfterMs: 10_000 });
    await lock.acquire("install");

    const metadata = JSON.parse(await fs.readFile(lockPath, "utf8"));
    expect(metadata.pid).toBe(process.pid);
    await lock.release();
  });

  it("reclaims a lock whose recorded process no longer exists", async () => {
    const directory = await createTemporaryDirectory();
    const lockPath = path.join(directory, ".operation.lock");
    await fs.writeFile(
      lockPath,
      JSON.stringify({ pid: 2147483646, createdAt: Date.now(), operation: "x" }),
    );

    const lock = new ModelOperationLock({ lockPath });
    await lock.acquire("install");
    expect(JSON.parse(await fs.readFile(lockPath, "utf8")).pid).toBe(process.pid);
    await lock.release();
  });

  it("refuses a fresh lock with invalid metadata", async () => {
    const directory = await createTemporaryDirectory();
    const lockPath = path.join(directory, ".operation.lock");
    await fs.writeFile(lockPath, "{not json");

    const lock = new ModelOperationLock({ lockPath, staleAfterMs: 10_000 });
    await expect(lock.acquire("install")).rejects.toThrow(/unreadable/i);
    expect(await exists(lockPath)).toBe(true);
  });
});
