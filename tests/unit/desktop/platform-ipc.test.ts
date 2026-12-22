import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from "node:crypto";

import type { SecureCredentialStore } from "../../../core/security/SecureCredentialStore";

const BASE_URL = "https://platform.example.test";
const WEBSITE_URL = "https://site.example.test";

const mocks = vi.hoisted(() => {
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => Promise<unknown>
  >();
  return {
    handlers,
    openExternal: vi.fn(async (_url: string) => undefined),
    mainWindow: null as null | {
      isDestroyed: () => boolean;
      webContents: { id: number };
    },
  };
});

vi.mock("electron", () => ({
  app: { isPackaged: false },
  ipcMain: {
    handle: (
      channel: string,
      handler: (event: unknown, ...args: unknown[]) => Promise<unknown>,
    ) => {
      mocks.handlers.set(channel, handler);
    },
    removeHandler: (channel: string) => {
      mocks.handlers.delete(channel);
    },
  },
  shell: { openExternal: mocks.openExternal },
}));

vi.mock("../../../desktop/main/windowManager", () => ({
  getMainWindow: () => mocks.mainWindow,
}));

import { registerPlatformIpc } from "../../../desktop/ipc/platform.ipc";
import { IPC_CHANNELS } from "../../../shared/constants/events";

const MAIN_WINDOW_ID = 7;
const TRUSTED_EVENT = {
  sender: { id: MAIN_WINDOW_ID, isDestroyed: () => false },
};

class FakeCredentialStore {
  public secure = true;
  public readonly entries = new Map<string, string>();

  public isSecureStorageAvailable(): boolean {
    return this.secure;
  }

  public async getDecryptedCredential(
    profileId: string,
    providerId: string,
  ): Promise<string | undefined> {
    return this.entries.get(`${profileId}:${providerId}`);
  }

  public async storeCredential(
    profileId: string,
    providerId: string,
    secret: string,
  ): Promise<void> {
    this.entries.set(`${profileId}:${providerId}`, secret);
  }

  public deleteCredential(profileId: string, providerId: string): boolean {
    return this.entries.delete(`${profileId}:${providerId}`);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];

function requestUrl(input: FetchInput): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function requestHeaders(init?: FetchInit): Headers {
  return new Headers(init?.headers);
}

function setup(
  store: FakeCredentialStore,
  extra: { baseUrl?: string; websiteUrl?: string } = {},
) {
  const cleanup = registerPlatformIpc({
    credentialStore: store as unknown as SecureCredentialStore,
    baseUrl: extra.baseUrl ?? BASE_URL,
    websiteUrl: extra.websiteUrl ?? WEBSITE_URL,
    pollIntervalMs: 50,
  });
  return {
    cleanup,
    invoke: (channel: string, ...args: unknown[]) =>
      mocks.handlers.get(channel)!(TRUSTED_EVENT, ...args),
    invokeRaw: (channel: string, ...args: unknown[]) =>
      mocks.handlers.get(channel)!,
  };
}

const sessionKey = "__veyra_platform__:veyra-platform-session-v1";
const installationKey =
  "__veyra_platform__:veyra-platform-installation-v1";

function storedSession(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    accessToken: "access-valid",
    refreshToken: "refresh-valid",
    expiresAt: Date.now() + 30 * 60_000,
    user: { id: "user-1", email: "user@example.com", emailConfirmed: true },
    installationId: "install-1",
    ...overrides,
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.handlers.clear();
  mocks.mainWindow = {
    isDestroyed: () => false,
    webContents: { id: MAIN_WINDOW_ID },
  };
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Platform IPC — sender and configuration validation", () => {
  it("rejects requests from a renderer that is not the main window", async () => {
    const store = new FakeCredentialStore();
    setup(store);
    mocks.mainWindow = {
      isDestroyed: () => false,
      webContents: { id: 999 },
    };

    await expect(
      mocks.handlers.get(IPC_CHANNELS.PLATFORM_SIGN_IN)!(TRUSTED_EVENT, {
        email: "user@example.com",
        password: "correct-horse-battery",
      }),
    ).rejects.toThrow(/untrusted renderer/i);
    await expect(
      mocks.handlers.get(IPC_CHANNELS.PLATFORM_GET_STATE)!(TRUSTED_EVENT),
    ).rejects.toThrow(/untrusted renderer/i);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects requests when the main window is destroyed", async () => {
    const store = new FakeCredentialStore();
    setup(store);
    mocks.mainWindow = {
      isDestroyed: () => true,
      webContents: { id: MAIN_WINDOW_ID },
    };

    await expect(
      mocks.handlers.get(IPC_CHANNELS.PLATFORM_SIGN_OUT)!(TRUSTED_EVENT),
    ).rejects.toThrow(/untrusted renderer/i);
  });

  it("requires HTTPS for non-local Platform and Website URLs", () => {
    const store = new FakeCredentialStore();
    expect(() =>
      registerPlatformIpc({
        credentialStore: store as unknown as SecureCredentialStore,
        baseUrl: "http://platform.example.test",
        websiteUrl: WEBSITE_URL,
      }),
    ).toThrow(/HTTPS/);
    expect(() =>
      registerPlatformIpc({
        credentialStore: store as unknown as SecureCredentialStore,
        baseUrl: BASE_URL,
        websiteUrl: "http://site.example.test",
      }),
    ).toThrow(/HTTPS/);
  });

  it("removes every registered handler on cleanup", () => {
    const store = new FakeCredentialStore();
    const { cleanup } = setup(store);
    expect(mocks.handlers.size).toBeGreaterThan(0);
    cleanup();
    expect(mocks.handlers.size).toBe(0);
  });

  it("getState never exposes tokens", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(sessionKey, storedSession());
    const { invoke } = setup(store);

    const state = (await invoke(IPC_CHANNELS.PLATFORM_GET_STATE)) as Record<
      string,
      unknown
    >;
    const serialized = JSON.stringify(state);

    expect(state.authenticated).toBe(true);
    expect(state.secureStorageAvailable).toBe(true);
    expect(serialized).not.toContain("access-valid");
    expect(serialized).not.toContain("refresh-valid");
  });

  it("opens the allowlisted Website device approval page", async () => {
    const store = new FakeCredentialStore();
    const { invoke } = setup(store);

    await expect(
      invoke(IPC_CHANNELS.PLATFORM_OPEN_WEBSITE, "devices"),
    ).resolves.toEqual({ opened: true });
    expect(mocks.openExternal).toHaveBeenCalledWith(
      `${WEBSITE_URL}/dashboard/devices`,
    );
  });

  it("rejects website destinations outside the allowlist", async () => {
    const store = new FakeCredentialStore();
    const { invoke } = setup(store);

    await expect(
      invoke(IPC_CHANNELS.PLATFORM_OPEN_WEBSITE, "admin/devices"),
    ).rejects.toThrow(/not available/i);
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });
});

describe("Platform IPC — email sign-in", () => {
  it("signs in with valid credentials and stores the session in the secure store", async () => {
    const store = new FakeCredentialStore();
    const { invoke } = setup(store);
    fetchMock.mockImplementation(async (input: FetchInput) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/auth/login")) {
        return jsonResponse({
          accessToken: "access-new",
          refreshToken: "refresh-new",
          expiresIn: 3600,
          user: { id: "user-1", email: "user@example.com", emailConfirmed: true },
        });
      }
      return jsonResponse({ error: { message: "not found" } }, 404);
    });

    const result = (await invoke(
      IPC_CHANNELS.PLATFORM_SIGN_IN,
      "user@example.com",
      "correct-horse-battery",
    )) as { authenticated: boolean; user: { email: string } };

    expect(result).toMatchObject({
      authenticated: true,
      user: { id: "user-1", email: "user@example.com" },
    });
    const stored = JSON.parse(store.entries.get(sessionKey) ?? "{}");
    expect(stored.accessToken).toBe("access-new");
    expect(stored.refreshToken).toBe("refresh-new");
    expect(stored.expiresAt).toBeGreaterThan(Date.now() + 3_000_000);
    expect(store.entries.get(installationKey)).toMatch(/.+/);
    expect(JSON.stringify(result)).not.toContain("access-new");
    expect(JSON.stringify(result)).not.toContain("refresh-new");
  });

  it("does not send malformed credentials to the Platform", async () => {
    const store = new FakeCredentialStore();
    const { invoke } = setup(store);

    await expect(
      invoke(IPC_CHANNELS.PLATFORM_SIGN_IN, "not-an-email", "longenoughpassword"),
    ).rejects.toThrow(/valid email/i);
    await expect(
      invoke(IPC_CHANNELS.PLATFORM_SIGN_IN, "user@example.com", "short"),
    ).rejects.toThrow(/valid password/i);
    await expect(
      invoke(IPC_CHANNELS.PLATFORM_SIGN_IN, "user@example.com", "x".repeat(1025)),
    ).rejects.toThrow(/valid password/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to sign in when secure storage is unavailable", async () => {
    const store = new FakeCredentialStore();
    store.secure = false;
    const { invoke } = setup(store);

    await expect(
      invoke(IPC_CHANNELS.PLATFORM_SIGN_IN, "user@example.com", "correct-horse-battery"),
    ).rejects.toThrow(/secure storage is unavailable/i);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.entries.size).toBe(0);
  });

  it("never stores a session when the Platform rejects the login", async () => {
    const store = new FakeCredentialStore();
    const { invoke } = setup(store);
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: { message: "Invalid credentials", code: "INVALID_CREDENTIALS" } },
        401,
      ),
    );

    await expect(
      invoke(IPC_CHANNELS.PLATFORM_SIGN_IN, "user@example.com", "wrong-password-123"),
    ).rejects.toThrow(/Invalid credentials/);
    expect(store.entries.has(sessionKey)).toBe(false);
  });

  it("does not persist a NaN expiry when the Platform omits expiresIn", async () => {
    const store = new FakeCredentialStore();
    const { invoke } = setup(store);
    fetchMock.mockResolvedValue(
      jsonResponse({
        accessToken: "access-new",
        refreshToken: "refresh-new",
        user: { id: "user-1", email: "user@example.com", emailConfirmed: true },
      }),
    );

    await invoke(
      IPC_CHANNELS.PLATFORM_SIGN_IN,
      "user@example.com",
      "correct-horse-battery",
    );

    const stored = JSON.parse(store.entries.get(sessionKey) ?? "{}");
    expect(Number.isFinite(stored.expiresAt)).toBe(true);
    expect(stored.expiresAt).toBeLessThanOrEqual(Date.now());
  });
});

describe("Platform IPC — session refresh", () => {
  it("does not call refresh while the access token is still valid", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(sessionKey, storedSession());
    const { invoke } = setup(store);
    fetchMock.mockImplementation(async (input: FetchInput) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/auth/refresh")) {
        throw new Error("refresh should not be called");
      }
      return jsonResponse({});
    });

    await invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT);
    expect(
      fetchMock.mock.calls.some(([input]) =>
        requestUrl(input).endsWith("/api/v1/auth/refresh"),
      ),
    ).toBe(false);
  });

  it("shares a single refresh across concurrent requests", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(
      sessionKey,
      storedSession({ expiresAt: Date.now() - 1_000 }),
    );
    const { invoke } = setup(store);

    let refreshCalls = 0;
    let releaseRefresh: (() => void) | undefined;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });

    fetchMock.mockImplementation(async (input: FetchInput, init?: FetchInit) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        await refreshGate;
        return jsonResponse({
          accessToken: "access-refreshed",
          refreshToken: "refresh-rotated",
          expiresIn: 3600,
        });
      }
      const auth = requestHeaders(init).get("Authorization");
      if (auth !== "Bearer access-refreshed") {
        return jsonResponse({ error: { message: "unauthorized" } }, 401);
      }
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({ profile: { id: "user-1", email: "user@example.com" } });
      }
      if (url.endsWith("/api/v1/devices")) {
        return jsonResponse({
          devices: [
            { id: "device-1", installationId: "install-1", isAuthorized: true, isRevoked: false },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const first = invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT);
    const second = invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT);
    // Let both requests reach the refresh gate before releasing.
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseRefresh?.();

    const [a, b] = (await Promise.all([first, second])) as Array<
      Record<string, unknown>
    >;

    expect(refreshCalls).toBe(1);
    expect(a.authorization).toBe("authorized");
    expect(b.authorization).toBe("authorized");
    const stored = JSON.parse(store.entries.get(sessionKey) ?? "{}");
    expect(stored.refreshToken).toBe("refresh-rotated");
  });

  it("keeps the stored session when refresh fails transiently", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(
      sessionKey,
      storedSession({ expiresAt: Date.now() - 1_000 }),
    );
    const { invoke } = setup(store);
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await expect(
      invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT),
    ).rejects.toThrow(/fetch failed/);

    expect(store.entries.has(sessionKey)).toBe(true);
    expect(store.entries.get(sessionKey)).toContain("refresh-valid");
  });

  it("clears only the session when the refresh token is definitively rejected", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(
      sessionKey,
      storedSession({ expiresAt: Date.now() - 1_000 }),
    );
    store.entries.set(installationKey, "install-1");
    store.entries.set("default:openai", "encrypted-bye-key");
    const { invoke } = setup(store);
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: "Refresh token revoked" } }, 401),
    );

    await expect(
      invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT),
    ).rejects.toThrow(/session expired/i);

    expect(store.entries.has(sessionKey)).toBe(false);
    expect(store.entries.get(installationKey)).toBe("install-1");
    expect(store.entries.get("default:openai")).toBe("encrypted-bye-key");

    const state = (await invoke(IPC_CHANNELS.PLATFORM_GET_STATE)) as {
      authenticated: boolean;
    };
    expect(state.authenticated).toBe(false);
  });

  it("loads account data even when the optional /auth/me call fails", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(sessionKey, storedSession());
    const { invoke } = setup(store);
    fetchMock.mockImplementation(async (input: FetchInput) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({ error: { message: "gateway" } }, 502);
      }
      if (url.endsWith("/api/v1/devices")) {
        return jsonResponse({
          devices: [
            { id: "device-1", installationId: "install-1", isAuthorized: true, isRevoked: false },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const account = (await invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT)) as {
      user: { id: string; email: string };
      profile: { id: string; email: string };
      authorization: string;
    };

    expect(account.user).toMatchObject({ id: "user-1", email: "user@example.com" });
    expect(account.profile).toMatchObject({ id: "user-1", email: "user@example.com" });
    expect(account.authorization).toBe("authorized");
  });

  it("prefers the Platform /auth/me emailConfirmed state over a stale cached session", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(
      sessionKey,
      storedSession({
        user: { id: "user-1", email: "user@example.com", emailConfirmed: false },
      }),
    );
    const { invoke } = setup(store);
    fetchMock.mockImplementation(async (input: FetchInput) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({
          profile: {
            id: "user-1",
            email: "user@example.com",
            emailConfirmed: true,
          },
        });
      }
      if (url.endsWith("/api/v1/devices")) {
        return jsonResponse({
          devices: [
            { id: "device-1", installationId: "install-1", isAuthorized: true, isRevoked: false },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const account = (await invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT)) as {
      user: { emailConfirmed: boolean };
    };

    expect(account.user.emailConfirmed).toBe(true);
  });
});

describe("Platform IPC — sign out and revocation", () => {
  it("revokes server-side, clears the local session, and returns signed out", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(sessionKey, storedSession());
    store.entries.set(installationKey, "install-1");
    const { invoke } = setup(store);
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input: FetchInput, init?: FetchInit) => {
      const url = requestUrl(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/api/v1/auth/logout")) {
        expect(requestHeaders(init).get("Authorization")).toBe("Bearer access-valid");
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    });

    const result = await invoke(IPC_CHANNELS.PLATFORM_SIGN_OUT);

    expect(result).toEqual({ authenticated: false });
    expect(calls).toContain(`POST ${BASE_URL}/api/v1/auth/logout`);
    expect(store.entries.has(sessionKey)).toBe(false);
    expect(store.entries.get(installationKey)).toBe("install-1");
  });

  it("still signs out locally when the logout request fails", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(sessionKey, storedSession());
    const { invoke } = setup(store);
    fetchMock.mockRejectedValue(new TypeError("network down"));

    await expect(invoke(IPC_CHANNELS.PLATFORM_SIGN_OUT)).resolves.toEqual({
      authenticated: false,
    });
    expect(store.entries.has(sessionKey)).toBe(false);
  });

  it("reports a revoked device from the account snapshot", async () => {
    const store = new FakeCredentialStore();
    store.entries.set(sessionKey, storedSession());
    const { invoke } = setup(store);
    fetchMock.mockImplementation(async (input: FetchInput) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/devices")) {
        return jsonResponse({
          devices: [
            { id: "device-1", installationId: "install-1", isAuthorized: false, isRevoked: true },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const account = (await invoke(IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT)) as {
      authorization: string;
    };
    expect(account.authorization).toBe("revoked");
  });
});

describe("Platform IPC — browser sign-in", () => {
  function createBrowserMockHandler(store: FakeCredentialStore) {
    store.entries.set(installationKey, "install-1");
    let transactionId = "";
    let pollSecret = "";
    let devicePublicKey = "";
    let statusCalls = 0;
    const exchanges: Array<{
      accessToken: string;
      refreshToken: string;
      expiresAt: number;
    }> = [];
    let authorized = true;

    const handler = async (input: FetchInput, init?: FetchInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";

      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions` && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          devicePublicKey: string;
          pollSecret: string;
        };
        devicePublicKey = body.devicePublicKey;
        pollSecret = body.pollSecret;
        transactionId = "tx-1";
        return jsonResponse({
          transactionId,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
      }

      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions/tx-1/status`) {
        if (requestHeaders(init).get("X-Desktop-Auth-Poll-Secret") !== pollSecret) {
          return jsonResponse({ error: { message: "bad poll secret" } }, 401);
        }
        statusCalls += 1;
        return jsonResponse({ status: statusCalls >= 2 && authorized ? "authorized" : "pending" });
      }

      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions/tx-1/exchange` && method === "POST") {
        if (requestHeaders(init).get("X-Desktop-Auth-Poll-Secret") !== pollSecret) {
          return jsonResponse({ error: { message: "bad poll secret" } }, 401);
        }
        const ephemeral = generateKeyPairSync("x25519");
        const shared = diffieHellman({
          privateKey: ephemeral.privateKey,
          publicKey: createPublicKey({
            key: Buffer.from(devicePublicKey, "base64url"),
            format: "der",
            type: "spki",
          }),
        });
        const key = Buffer.from(
          hkdfSync(
            "sha256",
            shared,
            Buffer.from(transactionId),
            Buffer.from("veyra-desktop-session-v1"),
            32,
          ),
        );
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key, iv);
        const payload = {
          accessToken: "access-browser",
          refreshToken: "refresh-browser",
          expiresAt: Date.now() + 60 * 60_000,
          user: { id: "user-1", email: "user@example.com", emailConfirmed: true },
        };
        exchanges.push(payload);
        const ciphertext = Buffer.concat([
          cipher.update(Buffer.from(JSON.stringify(payload), "utf8")),
          cipher.final(),
        ]);
        return jsonResponse({
          sessionEnvelope: {
            version: 1,
            ephemeralPublicKey: ephemeral.publicKey
              .export({ format: "der", type: "spki" })
              .toString("base64url"),
            iv: iv.toString("base64url"),
            tag: cipher.getAuthTag().toString("base64url"),
            ciphertext: ciphertext.toString("base64url"),
          },
        });
      }

      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions/tx-1` && method === "DELETE") {
        return jsonResponse({ ok: true });
      }

      if (url === `${BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ profile: { id: "user-1", email: "user@example.com" } });
      }

      if (url === `${BASE_URL}/api/v1/devices/register` && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.installationId).toBe("install-1");
        return jsonResponse({ device: { id: "device-1" } });
      }

      if (url === `${BASE_URL}/api/v1/devices`) {
        const installationId =
          store.entries.get(installationKey) ?? "install-1";
        return jsonResponse({
          devices: [
            { id: "device-1", installationId, isAuthorized: true, isRevoked: false },
          ],
        });
      }

      return jsonResponse({}, 404);
    };

    return {
      handler,
      setAuthorized: (value: boolean) => {
        authorized = value;
      },
      getTransactions: () => ({ transactionId, pollSecret, devicePublicKey }),
    };
  }

  it("completes the encrypted browser transaction and registers the device", async () => {
    const store = new FakeCredentialStore();
    const browser = createBrowserMockHandler(store);
    fetchMock.mockImplementation(browser.handler);
    const { invoke } = setup(store);

    const result = (await invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)) as {
      authenticated: boolean;
      user: { id: string; email: string };
      deviceId: string;
    };

    expect(result).toEqual({
      authenticated: true,
      user: { id: "user-1", email: "user@example.com", emailConfirmed: true },
      deviceId: "device-1",
    });
    expect(mocks.openExternal).toHaveBeenCalledWith(
      `${WEBSITE_URL}/desktop-auth?transactionId=tx-1`,
    );
    const stored = JSON.parse(store.entries.get(sessionKey) ?? "{}");
    expect(stored.accessToken).toBe("access-browser");
    expect(stored.refreshToken).toBe("refresh-browser");
    expect(stored.deviceId).toBe("device-1");
    expect(JSON.stringify(result)).not.toContain("access-browser");
    expect(JSON.stringify(result)).not.toContain("refresh-browser");
  });

  it("reports a not-yet-authorized device after a successful sign-in", async () => {
    const store = new FakeCredentialStore();
    const browser = createBrowserMockHandler(store);
    fetchMock.mockImplementation(async (input: FetchInput, init?: FetchInit) => {
      const url = requestUrl(input);
      if (url === `${BASE_URL}/api/v1/devices`) {
        return jsonResponse({
          devices: [
            { id: "device-1", installationId: "install-1", isAuthorized: false, isRevoked: false },
          ],
        });
      }
      return browser.handler(input, init);
    });
    const { invoke } = setup(store);

    await expect(invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)).rejects.toThrow(
      /not yet authorized.*Website/i,
    );
  });

  it("cancels an in-flight sign-in, cleans up the transaction, and stores nothing", async () => {
    const store = new FakeCredentialStore();
    let deleteCalled = false;
    let createCalled = false;
    fetchMock.mockImplementation(async (input: FetchInput, init?: FetchInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions` && method === "POST") {
        createCalled = true;
        return jsonResponse({
          transactionId: "tx-cancel",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
      }
      if (url.endsWith("/tx-cancel/status")) {
        return jsonResponse({ status: "pending" });
      }
      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions/tx-cancel` && method === "DELETE") {
        deleteCalled = true;
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    });
    const { invoke } = setup(store);

    const pending = invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN);
    await vi.waitFor(() => expect(createCalled).toBe(true));
    await vi.waitFor(() => expect(mocks.openExternal).toHaveBeenCalled());
    const cancelled = (await invoke(
      IPC_CHANNELS.PLATFORM_CANCEL_BROWSER_SIGN_IN,
    )) as { cancelled: boolean };
    expect(cancelled.cancelled).toBe(true);

    await expect(pending).rejects.toThrow(/cancelled/i);
    expect(deleteCalled).toBe(true);
    expect(store.entries.has(sessionKey)).toBe(false);
  });

  it("rejects a second concurrent browser sign-in attempt", async () => {
    const store = new FakeCredentialStore();
    let createCalls = 0;
    let releaseCreate: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    fetchMock.mockImplementation(async (input: FetchInput, init?: FetchInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions` && method === "POST") {
        createCalls += 1;
        await gate;
        return jsonResponse(
          { error: { message: "should not finish" } },
          400,
        );
      }
      return jsonResponse({}, 404);
    });
    const { invoke } = setup(store);

    const first = invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN);
    await vi.waitFor(() => expect(createCalls).toBe(1));
    await expect(invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)).rejects.toThrow(
      /already in progress/i,
    );
    releaseCreate?.();
    await expect(first).rejects.toThrow(/should not finish/);
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });

  it("tolerates a transient status-poll failure without aborting the sign-in", async () => {
    const store = new FakeCredentialStore();
    const browser = createBrowserMockHandler(store);
    let statusAttempts = 0;
    fetchMock.mockImplementation(async (input: FetchInput, init?: FetchInit) => {
      if (requestUrl(input).endsWith("/status")) {
        statusAttempts += 1;
        if (statusAttempts === 1) throw new TypeError("network reset");
      }
      return browser.handler(input, init);
    });
    const { invoke } = setup(store);

    const result = (await invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)) as {
      authenticated: boolean;
    };
    expect(result.authenticated).toBe(true);
    expect(statusAttempts).toBeGreaterThanOrEqual(2);
  });

  it("refuses browser sign-in without secure storage", async () => {
    const store = new FakeCredentialStore();
    store.secure = false;
    const { invoke } = setup(store);

    await expect(invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)).rejects.toThrow(
      /secure storage is unavailable/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails cleanly when the browser reports the transaction cancelled", async () => {
    const store = new FakeCredentialStore();
    let deleteCalled = false;
    fetchMock.mockImplementation(async (input: FetchInput, init?: FetchInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions` && method === "POST") {
        return jsonResponse({
          transactionId: "tx-2",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
      }
      if (url.endsWith("/tx-2/status")) return jsonResponse({ status: "cancelled" });
      if (url === `${BASE_URL}/api/v1/auth/desktop/transactions/tx-2` && method === "DELETE") {
        deleteCalled = true;
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    });
    const { invoke } = setup(store);

    await expect(invoke(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN)).rejects.toThrow(
      /cancelled in the browser/i,
    );
    expect(deleteCalled).toBe(true);
    expect(store.entries.has(sessionKey)).toBe(false);
  });
});
