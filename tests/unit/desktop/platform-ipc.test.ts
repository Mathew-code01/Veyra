import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({
  openExternal: vi.fn(),
  getMainWindow: vi.fn(),
  getVersion: vi.fn(() => "0.5.7"),
  handlers: new Map<string, (...args: any[]) => any>(),
}));

vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: electronMocks.getVersion },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: any[]) => any) => {
      electronMocks.handlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => electronMocks.handlers.delete(channel)),
  },
  shell: { openExternal: electronMocks.openExternal },
}));

vi.mock("../../../desktop/main/windowManager", () => ({
  getMainWindow: electronMocks.getMainWindow,
}));

import type { SecureCredentialStore } from "../../../core/security/SecureCredentialStore";
import { registerPlatformIpc } from "../../../desktop/ipc/platform.ipc";
import { IPC_CHANNELS } from "../../../shared/constants/events";

const transactionId = "8e03978e-40d5-43e8-bc93-6894a57f9324";

function makeCredentialStore() {
  return {
    isSecureStorageAvailable: vi.fn(() => true),
    getDecryptedCredential: vi.fn(async () => undefined),
    storeCredential: vi.fn(async () => undefined),
    deleteCredential: vi.fn(() => true),
  } as unknown as SecureCredentialStore & {
    getDecryptedCredential: ReturnType<typeof vi.fn>;
    storeCredential: ReturnType<typeof vi.fn>;
    deleteCredential: ReturnType<typeof vi.fn>;
  };
}

function makeEvent() {
  return {
    sender: {
      id: 7,
      isDestroyed: () => false,
    },
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setup(fetchImplementation: typeof fetch) {
  const statuses: unknown[] = [];
  const window = {
    isDestroyed: () => false,
    webContents: {
      id: 7,
      isDestroyed: () => false,
      send: vi.fn((_channel: string, status: unknown) => statuses.push(status)),
    },
  };
  electronMocks.getMainWindow.mockReturnValue(window);
  electronMocks.handlers.clear();
  const cleanup = registerPlatformIpc({
    credentialStore: makeCredentialStore(),
    baseUrl: "https://platform.example",
    websiteUrl: "https://veyra.example",
    authPollIntervalMs: 2,
    browserLaunchSlowMs: 10,
    browserAuthMaxWaitMs: 2_000,
  });
  vi.stubGlobal("fetch", fetchImplementation);
  return { handlers: electronMocks.handlers, statuses, cleanup };
}

beforeEach(() => {
  vi.resetAllMocks();
  electronMocks.getVersion.mockReturnValue("0.5.7");
  electronMocks.openExternal.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("registerPlatformIpc", () => {
  it("caches backend compatibility and reports a required desktop upgrade", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        ok: true,
        version: "0.1.0",
        apiVersion: "v1",
        minimumSupportedDesktopVersion: "0.6.0",
      }),
    );
    const { handlers, cleanup } = setup(fetchMock);
    const handler = handlers.get(IPC_CHANNELS.PLATFORM_GET_COMPATIBILITY)!;

    await expect(handler(makeEvent())).resolves.toMatchObject({
      state: "update-required",
      minimumSupportedDesktopVersion: "0.6.0",
    });
    await handler(makeEvent());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("allows cancellation while compatibility checking is still pending", async () => {
    let resolveCompatibility!: (response: Response) => void;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input).endsWith("/api/v1/version")) {
        return new Promise<Response>((resolve) => {
          resolveCompatibility = resolve;
        });
      }
      throw new Error("Unexpected request");
    }) as typeof fetch;
    const { handlers, cleanup } = setup(fetchMock);
    const attempt = handlers.get(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)!(makeEvent());

    await expect(
      handlers.get(IPC_CHANNELS.PLATFORM_CANCEL_BROWSER_SIGN_IN)!(makeEvent()),
    ).resolves.toEqual({ cancelled: true });
    resolveCompatibility(jsonResponse({ ok: true, version: "0.1.0", apiVersion: "v1" }));
    await expect(attempt).rejects.toThrow(/cancelled/i);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(electronMocks.openExternal).not.toHaveBeenCalled();
    cleanup();
  });

  it("shares a single browser attempt and keeps waiting when browser launch is slow", async () => {
    electronMocks.openExternal.mockReturnValue(new Promise<void>(() => undefined));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/version")) {
        return jsonResponse({ ok: true, version: "0.1.0", apiVersion: "v1" });
      }
      if (url.endsWith("/api/v1/auth/desktop/transactions")) {
        return jsonResponse({
          transactionId,
          expiresAt: new Date(Date.now() + 30_000).toISOString(),
        });
      }
      if (url.endsWith(`/api/v1/auth/desktop/transactions/${transactionId}/status`)) {
        return jsonResponse({ status: "pending" });
      }
      if (url.endsWith(`/api/v1/auth/desktop/transactions/${transactionId}`)) {
        return jsonResponse({ cancelled: true });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    const { handlers, statuses, cleanup } = setup(fetchMock);
    const signIn = handlers.get(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)!;
    const firstAttempt = signIn(makeEvent());
    const secondAttempt = signIn(makeEvent());

    await vi.waitFor(() => {
      expect(statuses).toContainEqual(expect.objectContaining({ phase: "browser-slow" }));
    });
    await expect(
      handlers.get(IPC_CHANNELS.PLATFORM_CANCEL_BROWSER_SIGN_IN)!(makeEvent()),
    ).resolves.toEqual({ cancelled: true });
    await expect(firstAttempt).rejects.toThrow(/cancelled/i);
    await expect(secondAttempt).rejects.toThrow(/cancelled/i);

    expect(electronMocks.openExternal).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/transactions"))).toHaveLength(1);
    cleanup();
  });
});
