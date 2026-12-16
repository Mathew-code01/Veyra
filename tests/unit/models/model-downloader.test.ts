import { promises as fs } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModelDownloader } from "../../../core/models/ModelDownloader";
import { ModelDownloadError } from "../../../core/models/ModelDownloadError";
import { ModelPackageDownloader } from "../../../core/models/ModelPackageDownloader";
import {
  fullResponse,
  makeArtifact,
  makeModel,
  partialResponse,
} from "./model-test-helpers";

const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "veyra-downloader-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const PAYLOAD = Buffer.from("0123456789abcdef");
const MODEL_URL = "https://models.example.test/model.bin";

function artifactFor(data: Buffer) {
  return makeArtifact("model", "model.bin", data);
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

describe("ModelDownloader", () => {
  it("downloads a fresh artifact, verifies SHA-256, and reports progress phases", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    fetchMock.mockResolvedValue(fullResponse(PAYLOAD));

    const phases: string[] = [];
    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        onProgress: (progress) => phases.push(progress.phase),
      },
    );

    const finalPath = path.join(directory, "model.bin");
    expect(result).toMatchObject({
      modelId: "test-model",
      artifactId: "model",
      filename: "model.bin",
      filePath: finalPath,
      bytesDownloaded: PAYLOAD.length,
      sha256: artifact.sha256,
      resumed: false,
      attempts: 1,
    });
    expect(await fs.readFile(finalPath)).toEqual(PAYLOAD);
    expect(await exists(`${finalPath}.part`)).toBe(false);
    expect(await exists(`${finalPath}.bak`)).toBe(false);
    expect(phases[0]).toBe("preparing");
    expect(phases).toContain("verifying");
    expect(phases[phases.length - 1]).toBe("completed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(MODEL_URL);
    expect(new Headers(init.headers).get("Range")).toBeNull();
  });

  it("reuses a verified existing artifact without touching the network", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    await fs.writeFile(path.join(directory, "model.bin"), PAYLOAD);

    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      { destinationDirectory: directory, diskSafetyBufferBytes: 0 },
    );

    expect(result.attempts).toBe(0);
    expect(result.resumed).toBe(false);
    expect(result.sha256).toBe(artifact.sha256);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("redownloads when the existing artifact has been modified", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    await fs.writeFile(path.join(directory, "model.bin"), Buffer.from("corrupted!!!!!!!"));
    fetchMock.mockResolvedValue(fullResponse(PAYLOAD));

    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      { destinationDirectory: directory, diskSafetyBufferBytes: 0 },
    );

    expect(result.attempts).toBe(1);
    expect(await fs.readFile(path.join(directory, "model.bin"))).toEqual(PAYLOAD);
  });

  it("resumes a partial download using an HTTP Range request", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    const rangeStart = 6;
    await fs.writeFile(
      path.join(directory, "model.bin.part"),
      PAYLOAD.subarray(0, rangeStart),
    );
    fetchMock.mockResolvedValue(
      partialResponse(PAYLOAD, rangeStart, PAYLOAD.length),
    );

    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      { destinationDirectory: directory, diskSafetyBufferBytes: 0 },
    );

    expect(result).toMatchObject({
      resumed: true,
      attempts: 1,
      bytesDownloaded: PAYLOAD.length,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(MODEL_URL);
    expect(new Headers(init.headers).get("Range")).toBe(`bytes=${rangeStart}-`);
    expect(await fs.readFile(path.join(directory, "model.bin"))).toEqual(PAYLOAD);
    expect(await exists(path.join(directory, "model.bin.part"))).toBe(false);
  });

  it("restarts cleanly when the server ignores the Range header", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    await fs.writeFile(
      path.join(directory, "model.bin.part"),
      PAYLOAD.subarray(0, 4),
    );
    fetchMock.mockResolvedValue(fullResponse(PAYLOAD));

    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      { destinationDirectory: directory, diskSafetyBufferBytes: 0 },
    );

    expect(result.bytesDownloaded).toBe(PAYLOAD.length);
    expect(await fs.readFile(path.join(directory, "model.bin"))).toEqual(PAYLOAD);
  });

  it("retries a transient HTTP 503 and succeeds", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    let calls = 0;
    fetchMock.mockImplementation(async () => {
      calls += 1;
      return calls === 1
        ? new Response("busy", { status: 503 })
        : fullResponse(PAYLOAD);
    });

    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        retryBaseDelayMs: 100,
        maxRetries: 2,
      },
    );

    expect(result.attempts).toBe(2);
    expect(calls).toBe(2);
    expect(await fs.readFile(path.join(directory, "model.bin"))).toEqual(PAYLOAD);
  });

  it("resumes after the connection drops mid-stream and keeps the partial file", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    const splitAt = 7;
    let calls = 0;

    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(new Uint8Array(PAYLOAD.subarray(0, splitAt)));
            } else {
              controller.error(
                Object.assign(new Error("connection reset"), {
                  code: "ECONNRESET",
                }),
              );
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-length": String(PAYLOAD.length) },
        });
      }
      expect(new Headers(init?.headers).get("Range")).toBe(`bytes=${splitAt}-`);
      return partialResponse(PAYLOAD, splitAt, PAYLOAD.length);
    });

    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        retryBaseDelayMs: 100,
        maxRetries: 2,
      },
    );

    expect(result.resumed).toBe(true);
    expect(result.attempts).toBe(2);
    expect(await fs.readFile(path.join(directory, "model.bin"))).toEqual(PAYLOAD);
  });

  it("aborts mid-download and keeps the partial file by default", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    const controller = new AbortController();
    let sent = false;
    fetchMock.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(streamController) {
            if (!sent) {
              sent = true;
              streamController.enqueue(new Uint8Array(PAYLOAD.subarray(0, 4)));
            } else {
              controller.abort();
              streamController.error(new Error("aborted"));
            }
          },
        }),
        { status: 200, headers: { "content-length": String(PAYLOAD.length) } },
      ),
    );

    await expect(
      new ModelDownloader().downloadArtifact("test-model", artifact, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        signal: controller.signal,
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ code: "ABORTED" });

    expect(await exists(path.join(directory, "model.bin"))).toBe(false);
    expect(await exists(path.join(directory, "model.bin.part"))).toBe(true);
  });

  it("removes the partial file on abort when keepPartialOnAbort is false", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    const controller = new AbortController();
    let sent = false;
    fetchMock.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(streamController) {
            if (!sent) {
              sent = true;
              streamController.enqueue(new Uint8Array(PAYLOAD.subarray(0, 4)));
            } else {
              controller.abort();
              streamController.error(new Error("aborted"));
            }
          },
        }),
        { status: 200, headers: { "content-length": String(PAYLOAD.length) } },
      ),
    );

    await expect(
      new ModelDownloader().downloadArtifact("test-model", artifact, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        signal: controller.signal,
        maxRetries: 0,
        keepPartialOnAbort: false,
      }),
    ).rejects.toMatchObject({ code: "ABORTED" });

    expect(await exists(path.join(directory, "model.bin.part"))).toBe(false);
  });

  it("rejects a checksum mismatch, removes the bad partial, and never replaces the working model", async () => {
    const directory = await createTemporaryDirectory();
    const expected = Buffer.from("AAAAAAAAAA");
    const corrupt = Buffer.from("BBBBBBBBBB");
    const artifact = artifactFor(expected);
    const finalPath = path.join(directory, "model.bin");
    await fs.writeFile(finalPath, Buffer.from("old-working-model"));

    fetchMock.mockImplementation(async () => fullResponse(corrupt));

    await expect(
      new ModelDownloader().downloadArtifact("test-model", artifact, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        maxRetries: 1,
        retryBaseDelayMs: 100,
      }),
    ).rejects.toMatchObject({ code: "CHECKSUM_MISMATCH" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await fs.readFile(finalPath)).toEqual(Buffer.from("old-working-model"));
    expect(await exists(`${finalPath}.part`)).toBe(false);
    expect(await exists(`${finalPath}.bak`)).toBe(false);
  });

  it("refuses to start when disk space including the safety buffer is insufficient", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);

    const error = await new ModelDownloader()
      .downloadArtifact("test-model", artifact, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 10 ** 15,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ModelDownloadError);
    expect((error as ModelDownloadError).code).toBe("DISK_SPACE");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects artifact filenames that escape the destination directory", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = {
      ...artifactFor(PAYLOAD),
      filename: "../escape.bin",
    };

    await expect(
      new ModelDownloader().downloadArtifact("test-model", artifact, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
      }),
    ).rejects.toMatchObject({ code: "INVALID_ARTIFACT" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await exists(path.join(path.dirname(directory), "escape.bin"))).toBe(
      false,
    );
  });

  it("rejects malformed artifact metadata before any request", async () => {
    const directory = await createTemporaryDirectory();
    const base = artifactFor(PAYLOAD);

    for (const artifact of [
      { ...base, url: "" },
      { ...base, id: "  " },
      { ...base, sizeBytes: 0 },
      { ...base, sha256: "not-a-sha" },
    ]) {
      await expect(
        new ModelDownloader().downloadArtifact("test-model", artifact, {
          destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        }),
      ).rejects.toMatchObject({ code: "INVALID_ARTIFACT" });
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ModelDownloader atomic replacement", () => {
  it("falls back to a backup swap when a direct rename is refused, then commits the new file", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    const finalPath = path.join(directory, "model.bin");
    await fs.writeFile(finalPath, Buffer.from("old-working-model"));
    fetchMock.mockResolvedValue(fullResponse(PAYLOAD));

    const realRename = fs.rename.bind(fs);
    let partialRenames = 0;
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(from).endsWith(".part") && String(to) === finalPath) {
        partialRenames += 1;
        if (partialRenames === 1) {
          throw Object.assign(new Error("file locked"), { code: "EPERM" });
        }
      }
      return realRename(from, to);
    });

    const result = await new ModelDownloader().downloadArtifact(
      "test-model",
      artifact,
      { destinationDirectory: directory, diskSafetyBufferBytes: 0 },
    );
    spy.mockRestore();

    expect(result.sha256).toBe(artifact.sha256);
    expect(await fs.readFile(finalPath)).toEqual(PAYLOAD);
    expect(await exists(`${finalPath}.bak`)).toBe(false);
    expect(partialRenames).toBe(2);
  });

  it("restores the original working model when the swap cannot complete", async () => {
    const directory = await createTemporaryDirectory();
    const artifact = artifactFor(PAYLOAD);
    const finalPath = path.join(directory, "model.bin");
    await fs.writeFile(finalPath, Buffer.from("old-working-model"));
    fetchMock.mockResolvedValue(fullResponse(PAYLOAD));

    const realRename = fs.rename.bind(fs);
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(from).endsWith(".part") && String(to) === finalPath) {
        throw Object.assign(new Error("file locked"), { code: "EPERM" });
      }
      return realRename(from, to);
    });

    const error = await new ModelDownloader()
      .downloadArtifact("test-model", artifact, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        maxRetries: 0,
      })
      .catch((caught: unknown) => caught);
    spy.mockRestore();

    expect(error).toBeInstanceOf(ModelDownloadError);
    expect((error as ModelDownloadError).code).toBe("FILE_SYSTEM");
    expect(await fs.readFile(finalPath)).toEqual(Buffer.from("old-working-model"));
    expect(await exists(`${finalPath}.bak`)).toBe(false);
  });
});

describe("ModelPackageDownloader", () => {
  it("downloads every artifact, aggregates progress, and identifies the primary artifact", async () => {
    const directory = await createTemporaryDirectory();
    const modelBytes = Buffer.from("model-bytes");
    const assetBytes = Buffer.from("asset-bytes!");
    const modelArtifact = makeArtifact("model", "model.bin", modelBytes, "model");
    const assetArtifact = makeArtifact("asset", "asset.bin", assetBytes, "asset");
    const model = makeModel([modelArtifact, assetArtifact]);

    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("model.bin")) return fullResponse(modelBytes);
      if (url.endsWith("asset.bin")) return fullResponse(assetBytes);
      throw new Error(`unexpected url ${url}`);
    });

    const progress: Array<{ packagePercentage: number; completedArtifacts: number }> = [];
    const result = await new ModelPackageDownloader().download(model, {
      destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
      onProgress: (event) =>
        progress.push({
          packagePercentage: event.packagePercentage,
          completedArtifacts: event.completedArtifacts,
        }),
    });

    expect(result.totalBytesDownloaded).toBe(
      modelBytes.length + assetBytes.length,
    );
    expect(result.totalBytesExpected).toBe(
      modelBytes.length + assetBytes.length,
    );
    expect(result.primaryArtifact.artifact.id).toBe("model");
    expect(result.artifacts).toHaveLength(2);
    expect(progress[progress.length - 1]).toEqual({
      packagePercentage: 100,
      completedArtifacts: 2,
    });
    expect(result.resumed).toBe(false);
    expect(await fs.readFile(path.join(directory, "asset.bin"))).toEqual(assetBytes);
  });

  it("stops between artifacts when the signal is aborted", async () => {
    const directory = await createTemporaryDirectory();
    const modelBytes = Buffer.from("model-bytes");
    const assetBytes = Buffer.from("asset-bytes!");
    const model = makeModel([
      makeArtifact("model", "model.bin", modelBytes, "model"),
      makeArtifact("asset", "asset.bin", assetBytes, "asset"),
    ]);
    const controller = new AbortController();
    let completed = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("model.bin")) return fullResponse(modelBytes);
      throw new Error(`unexpected request ${url}`);
    });

    await expect(
      new ModelPackageDownloader().download(model, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
        signal: controller.signal,
        onProgress: (event) => {
          if (event.phase === "completed") {
            completed += 1;
            if (completed === 1) controller.abort();
          }
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await exists(path.join(directory, "asset.bin"))).toBe(false);
  });

  it("rejects a package that has no primary model artifact", async () => {
    const directory = await createTemporaryDirectory();
    const model = makeModel([
      makeArtifact("asset", "asset.bin", Buffer.from("asset"), "asset"),
    ]);

    await expect(
      new ModelPackageDownloader().download(model, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
      }),
    ).rejects.toThrow(/role "model"/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a package whose required artifact id is not declared", async () => {
    const directory = await createTemporaryDirectory();
    const base = makeModel([
      makeArtifact("model", "model.bin", Buffer.from("model"), "model"),
    ]);
    const broken = {
      ...base,
      package: {
        artifacts: base.package!.artifacts,
        requiredArtifactIds: ["missing-artifact"],
      },
    };

    await expect(
      new ModelPackageDownloader().download(broken, {
        destinationDirectory: directory,
        diskSafetyBufferBytes: 0,
      }),
    ).rejects.toThrow(/requires artifact "missing-artifact"/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
