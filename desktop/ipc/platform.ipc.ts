import { app, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import os from 'node:os';
import type { SecureCredentialStore } from '../../core/security/SecureCredentialStore';
import { IPC_CHANNELS } from '../../shared/constants/events';
import { validateAiModeSelection } from '../../shared/validation/aiModes';
import { getMainWindow } from '../main/windowManager';

const SESSION_PROFILE = '__veyra_platform__';
const SESSION_PROVIDER = 'veyra-platform-session-v1';
const INSTALLATION_PROVIDER = 'veyra-platform-installation-v1';
const REQUEST_TIMEOUT_MS = 10_000;

/*
 * Packaged builds must ship with the deployed production endpoints. They are
 * deliberately not "localhost" defaults: a release that depends on an unset
 * environment variable used to abort startup before any window was created.
 * Environment variables still take precedence for staging and local testing.
 */
const PRODUCTION_PLATFORM_URL = 'https://veyra-platform.onrender.com';
const PRODUCTION_WEBSITE_URL = 'https://veyra-al.vercel.app';

interface PlatformUser { id: string; email: string; emailConfirmed: boolean; }
interface StoredSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: PlatformUser;
  installationId: string;
  deviceId?: string;
}

interface PlatformIpcOptions {
  credentialStore: SecureCredentialStore;
  baseUrl?: string;
  websiteUrl?: string;
  /**
   * Delay between desktop-auth status polls. Exposed so automated tests can
   * exercise the full flow without waiting on production timings.
   */
  pollIntervalMs?: number;
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

/**
 * A 401/403 from the Platform is authoritative: the refresh token is no longer
 * usable. Anything else (timeouts, 5xx, DNS) is treated as transient so a
 * flaky network never destroys a valid local session.
 */
function isDefinitiveAuthFailure(error: unknown): boolean {
  const status = errorStatus(error);
  return status === 401 || status === 403;
}

/**
 * Turn a Platform `expiresIn` value into an absolute expiry. Invalid values
 * are treated as already expired so the refresh path runs instead of producing
 * `NaN` timestamps that silently disable refresh forever.
 */
function expiryFromNow(expiresIn: unknown): number {
  const seconds =
    typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0
      ? expiresIn
      : 0;
  return Date.now() + seconds * 1000;
}

function configuredWebsiteUrl(value?: string): string {
  const raw =
    value?.trim() ||
    (app.isPackaged ? PRODUCTION_WEBSITE_URL : 'http://127.0.0.1:5174');
  if (!raw) throw new Error('VEYRA Website URL is not configured. Set VEYRA_WEBSITE_URL.');
  const url = new URL(raw);
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('VEYRA Website URL must use HTTPS outside local development.');
  return url.toString().replace(/\/$/, '');
}

function configuredBaseUrl(value?: string): string {
  const raw =
    value?.trim() ||
    (app.isPackaged ? PRODUCTION_PLATFORM_URL : 'http://127.0.0.1:3000');
  if (!raw) throw new Error('VEYRA Platform URL is not configured. Set VEYRA_PLATFORM_API_URL.');
  const url = new URL(raw);
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('VEYRA Platform URL must use HTTPS outside local development.');
  }
  return url.toString().replace(/\/$/, '');
}

function assertMainWindow(event: IpcMainInvokeEvent): void {
  const window = getMainWindow();
  if (!window || window.isDestroyed() || window.webContents.id !== event.sender.id || event.sender.isDestroyed()) {
    throw new Error('Platform account request rejected for an untrusted renderer.');
  }
}

function safeUser(value: unknown): PlatformUser {
  if (!value || typeof value !== 'object') throw new Error('Platform returned an invalid account response.');
  const user = value as Record<string, unknown>;
  if (typeof user.id !== 'string' || typeof user.email !== 'string') throw new Error('Platform returned an invalid account response.');
  return { id: user.id, email: user.email, emailConfirmed: user.emailConfirmed === true };
}

function platformName(): 'windows' | 'macos' | 'linux' {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  return 'linux';
}

export function registerPlatformIpc(options: PlatformIpcOptions): () => void {
  const baseUrl = configuredBaseUrl(options.baseUrl);
  const websiteUrl = configuredWebsiteUrl(options.websiteUrl);
  const store = options.credentialStore;
  const pollIntervalMs = Math.max(50, Math.floor(options.pollIntervalMs ?? 1_500));
  let cancelBrowserAuth: (() => void) | undefined;
  let browserSignInInFlight: Promise<unknown> | undefined;
  let refreshInFlight: Promise<StoredSession> | undefined;
  let installationIdInFlight: Promise<string> | undefined;

  const readStored = async (): Promise<StoredSession | undefined> => {
    const encoded = await store.getDecryptedCredential(SESSION_PROFILE, SESSION_PROVIDER);
    if (!encoded) return undefined;
    try {
      const value = JSON.parse(encoded) as StoredSession;
      if (!value.accessToken || !value.refreshToken || !value.user?.id || !value.installationId) return undefined;
      return value;
    } catch {
      return undefined;
    }
  };

  const writeStored = (session: StoredSession) => store.storeCredential(SESSION_PROFILE, SESSION_PROVIDER, JSON.stringify(session));

  const request = async <T>(path: string, init: RequestInit = {}, token?: string): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const headers = new Headers(init.headers);
      headers.set('Accept', 'application/json');
      if (init.body) headers.set('Content-Type', 'application/json');
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const response = await fetch(`${baseUrl}${path}`, { ...init, headers, signal: controller.signal });
      const body = await response.json().catch(() => ({})) as Record<string, any>;
      if (!response.ok) {
        const error = new Error(typeof body.error?.message === 'string' ? body.error.message : `Platform request failed (${response.status}).`);
        Object.assign(error, { status: response.status, code: body.error?.code });
        throw error;
      }
      return body as T;
    } finally {
      clearTimeout(timer);
    }
  };

  const installationId = async (): Promise<string> => {
    if (!installationIdInFlight) {
      installationIdInFlight = (async () => {
        const existing = await store.getDecryptedCredential(SESSION_PROFILE, INSTALLATION_PROVIDER);
        if (existing) return existing;
        const generated = randomUUID();
        await store.storeCredential(SESSION_PROFILE, INSTALLATION_PROVIDER, generated);
        return generated;
      })().finally(() => {
        installationIdInFlight = undefined;
      });
    }
    return installationIdInFlight;
  };

  const refreshIfNeeded = async (session: StoredSession): Promise<StoredSession> => {
    if (session.expiresAt > Date.now() + 60_000) return session;

    /*
     * Refresh tokens rotate on the Platform. Two concurrent requests must not
     * both spend the same refresh token, otherwise the loser is signed out.
     * All callers therefore share a single in-flight refresh.
     */
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        // Another caller may already have refreshed while this one queued.
        const current = (await readStored()) ?? session;
        if (current.expiresAt > Date.now() + 60_000) return current;

        let refreshed: {
          accessToken: string;
          refreshToken: string;
          expiresIn: number;
        };
        try {
          refreshed = await request<{
            accessToken: string;
            refreshToken: string;
            expiresIn: number;
          }>("/api/v1/auth/refresh", {
            method: "POST",
            body: JSON.stringify({ refreshToken: current.refreshToken }),
          });
        } catch (error) {
          if (isDefinitiveAuthFailure(error)) {
            // The stored session can never work again. Remove only the session
            // envelope; BYOK credentials and the installation id stay intact.
            store.deleteCredential(SESSION_PROFILE, SESSION_PROVIDER);
            throw new Error(
              "Your VEYRA session expired. Sign in again to continue.",
            );
          }
          throw error;
        }

        if (!refreshed.accessToken || !refreshed.refreshToken) {
          throw new Error(
            "Platform did not return a refreshed session. Sign in again.",
          );
        }

        const next: StoredSession = {
          ...current,
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          expiresAt: expiryFromNow(refreshed.expiresIn),
        };
        await writeStored(next);
        return next;
      })().finally(() => {
        refreshInFlight = undefined;
      });
    }

    return refreshInFlight;
  };

  const getState = async () => {
    const session = await readStored();
    return {
      authenticated: Boolean(session),
      secureStorageAvailable: store.isSecureStorageAvailable(),
      apiConfigured: Boolean(baseUrl),
      baseUrl,
      user: session?.user,
      deviceId: session?.deviceId,
    };
  };

  const signIn = async (email: unknown, password: unknown) => {
    if (!store.isSecureStorageAvailable()) throw new Error('OS-backed secure storage is unavailable; sign-in is disabled to protect your session.');
    if (typeof email !== 'string' || email.length > 320 || !email.includes('@')) throw new Error('Enter a valid email address.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024) throw new Error('Enter a valid password.');
    const result = await request<{
      accessToken: string; refreshToken: string; expiresIn: number; user: unknown;
    }>('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: email.trim(), password }) });
    if (!result.accessToken || !result.refreshToken) throw new Error('Platform did not return a persistent authenticated session.');
    const session: StoredSession = {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresAt: expiryFromNow(result.expiresIn),
      user: safeUser(result.user),
      installationId: await installationId(),
    };
    await writeStored(session);
    return { authenticated: true, user: session.user, deviceId: session.deviceId };
  };

  const browserSignIn = async () => {
    if (!store.isSecureStorageAvailable()) throw new Error('OS-backed secure storage is unavailable; sign-in is disabled to protect your session.');
    /*
     * Only one browser transaction may be open at a time. A second attempt
     * would otherwise overwrite the cancel handle and leak the first
     * transaction until it expires.
     */
    if (browserSignInInFlight) throw new Error('A browser sign-in is already in progress. Finish or cancel it first.');

    const run = (async () => {
      const transactionId = randomUUID();
      const pollSecret = randomBytes(32).toString('base64url');
      const pair = generateKeyPairSync('x25519');
      const privateKey = pair.privateKey.export({ format: 'der', type: 'pkcs8' });
      const devicePublicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
      const created = await request<{ transactionId: string; expiresAt: string }>('/api/v1/auth/desktop/transactions', {
        method: 'POST', body: JSON.stringify({ devicePublicKey, pollSecret }),
      });
      if (!created.transactionId) throw new Error('Platform did not create a desktop sign-in transaction.');
      const parsedDeadline = Date.parse(created.expiresAt);
      const deadline = Math.min(
        Number.isFinite(parsedDeadline) ? parsedDeadline : Number.POSITIVE_INFINITY,
        Date.now() + 10 * 60_000,
      );
      let cancelled = false;
      cancelBrowserAuth = () => { cancelled = true; };
      try {
        const authUrl = new URL('/desktop-auth', websiteUrl);
        authUrl.searchParams.set('transactionId', created.transactionId);
        await shell.openExternal(authUrl.toString());

        const sleep = () => new Promise((resolve) => setTimeout(resolve, pollIntervalMs));

        /*
         * Transient network errors while polling must not abandon a sign-in
         * that the user already completed in the browser. Only explicit
         * cancel/expiry, a missing transaction, or an auth failure ends the
         * loop early.
         */
        const pollStatus = async (): Promise<{ status: string } | null> => {
          try {
            return await request<{ status: string }>(`/api/v1/auth/desktop/transactions/${created.transactionId}/status`, {
              headers: { 'X-Desktop-Auth-Poll-Secret': pollSecret },
            });
          } catch (error) {
            const status = errorStatus(error);
            if (isDefinitiveAuthFailure(error) || status === 404 || status === 410) throw error;
            return null;
          }
        };

        const exchange = async () => {
          let lastError: unknown;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            if (attempt > 0) await sleep();
            try {
              return await request<{ sessionEnvelope: { version: 1; ephemeralPublicKey: string; iv: string; tag: string; ciphertext: string } }>(
                `/api/v1/auth/desktop/transactions/${created.transactionId}/exchange`,
                { method: 'POST', headers: { 'X-Desktop-Auth-Poll-Secret': pollSecret } },
              );
            } catch (error) {
              lastError = error;
              if (isDefinitiveAuthFailure(error) || errorStatus(error) === 404 || errorStatus(error) === 410) throw error;
            }
          }
          throw lastError;
        };

        while (Date.now() < deadline) {
          if (cancelled) throw new Error('Sign-in was cancelled. You can try again at any time.');
          await sleep();
          if (cancelled) throw new Error('Sign-in was cancelled. You can try again at any time.');
          const status = await pollStatus();
          if (!status) continue;
          if (status.status === 'cancelled') throw new Error('Sign-in was cancelled in the browser.');
          if (status.status === 'expired') throw new Error('This sign-in request expired. Please try again.');
          if (status.status !== 'authorized') continue;

          const exchanged = await exchange();
          const envelope = exchanged.sessionEnvelope;
          if (!envelope || envelope.version !== 1) throw new Error('Unsupported Desktop sign-in response.');
          const ephemeral = createPublicKey({ key: Buffer.from(envelope.ephemeralPublicKey, 'base64url'), format: 'der', type: 'spki' });
          const shared = diffieHellman({ privateKey: createPrivateKey({ key: privateKey, format: 'der', type: 'pkcs8' }), publicKey: ephemeral });
          const key = Buffer.from(hkdfSync('sha256', shared, Buffer.from(created.transactionId), Buffer.from('veyra-desktop-session-v1'), 32));
          const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
          decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
          const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]).toString('utf8');
          const payload = JSON.parse(plaintext) as { accessToken: string; refreshToken: string; expiresAt: number; user: unknown };
          if (!payload.accessToken || !payload.refreshToken || !(payload.expiresAt > Date.now())) throw new Error('The browser sign-in session expired. Start again.');
          const identity = await request<{
            profile: {
              id: string;
              email: string;
              emailConfirmed?: unknown;
            };
          }>('/api/v1/auth/me', {}, payload.accessToken);
          const claimed = payload.user && typeof payload.user === 'object' ? payload.user as Record<string, unknown> : {};
          const user = safeUser({
            ...identity.profile,
            emailConfirmed:
              typeof identity.profile.emailConfirmed === "boolean"
                ? identity.profile.emailConfirmed
                : claimed.emailConfirmed === true,
          });
          const session: StoredSession = {
            accessToken: payload.accessToken, refreshToken: payload.refreshToken, expiresAt: payload.expiresAt,
            user, installationId: await installationId(),
          };
          await writeStored(session);
          const registered = await registerDevice();
          const account = await refreshAccount();
          if (account.authorization !== 'authorized') throw new Error(account.authorization === 'revoked' ? 'This Desktop device has been revoked. Remove it from your Website account and register again.' : 'This device is not yet authorized by VEYRA Platform. Approve it in your VEYRA Website account under Devices, then refresh.');
          return { authenticated: true as const, user, deviceId: registered.deviceId };
        }
        throw new Error('Sign-in timed out. Return to VEYRA Desktop and try again.');
      } catch (error) {
        try { await request(`/api/v1/auth/desktop/transactions/${created.transactionId}`, { method: 'DELETE', headers: { 'X-Desktop-Auth-Poll-Secret': pollSecret } }); } catch { /* transaction expires automatically */ }
        throw error;
      } finally {
        cancelBrowserAuth = undefined;
      }
    })();

    browserSignInInFlight = run;
    try {
      return await run;
    } finally {
      if (browserSignInInFlight === run) browserSignInInFlight = undefined;
    }
  };

  const signOut = async () => {
    const session = await readStored();
    try {
      if (session) {
        const current = await refreshIfNeeded(session);
        await request('/api/v1/auth/logout', { method: 'POST' }, current.accessToken);
      }
    } catch {
      /*
       * Revoking server-side is best effort. A network outage or an expired
       * token must never trap the user in a signed-in state locally.
       */
    } finally {
      store.deleteCredential(SESSION_PROFILE, SESSION_PROVIDER);
    }
    return { authenticated: false };
  };

  const registerDevice = async () => {
    const stored = await readStored();
    if (!stored) throw new Error('Sign in to register this Desktop device.');
    const session = await refreshIfNeeded(stored);
    const result = await request<{ device: { id: string }; deviceCredentialHash?: string }>('/api/v1/devices/register', {
      method: 'POST',
      body: JSON.stringify({
        installationId: session.installationId,
        deviceName: `${os.platform()} desktop`,
        platform: platformName(),
      }),
    }, session.accessToken);
    const next = { ...session, deviceId: result.device.id };
    await writeStored(next);
    return { deviceId: result.device.id };
  };

  const refreshAccount = async () => {
    const stored = await readStored();
    if (!stored) throw new Error('Sign in to load your VEYRA account.');
    const session = await refreshIfNeeded(stored);
    // Each endpoint degrades independently: a missing optional endpoint must
    // never break sign-in or profile updates. The Platform remains authoritative.
    const paths = {
      profile: '/api/v1/auth/me',
      devices: '/api/v1/devices',
      entitlements: '/api/v1/entitlements',
      subscription: '/api/v1/subscriptions/current',
      credits: '/api/v1/credits/balance',
      usage: '/api/v1/usage',
      allowance: '/api/v1/usage/cloud-allowance',
      usageState: '/api/v1/subscriptions/usage/state',
      aiModes: '/api/v1/account/ai-modes',
      providerCredentials: '/api/v1/providers/credentials',
      region: '/api/v1/pricing/resolve',
    } as const;
    const keys = Object.keys(paths) as Array<keyof typeof paths>;
    const settled = await Promise.allSettled(
      keys.map((key) => request<Record<string, any>>(paths[key], {}, session.accessToken)),
    );
    const data = {} as Record<keyof typeof paths, Record<string, any>>;
    keys.forEach((key, index) => {
      data[key] = settled[index].status === 'fulfilled' ? settled[index].value : {};
    });

    const devices = data.devices;
    const ownDevice = (devices.devices ?? []).find((device: any) => device.installationId === session.installationId);
    const subscription = data.subscription.subscription ?? null;
    const allowance = data.allowance;
    const modes = data.aiModes.modes ?? null;
    const profileRecord = data.profile.profile as Record<string, unknown> | undefined;
    /*
     * `/auth/me` is optional for rendering the account. When it is unavailable
     * (transient gateway error, older Platform) fall back to the identity
     * captured at sign-in instead of failing the whole account load.
     */
    const user =
      profileRecord &&
      typeof profileRecord.id === "string" &&
      typeof profileRecord.email === "string"
        ? safeUser({
            id: profileRecord.id,
            email: profileRecord.email,
            emailConfirmed:
              typeof profileRecord.emailConfirmed === "boolean"
                ? profileRecord.emailConfirmed
                : session.user.emailConfirmed,
          })
        : session.user;
    return {
      user,
      profile: data.profile.profile ?? { id: session.user.id, email: session.user.email },
      devices: devices.devices ?? [],
      currentDevice: ownDevice ?? null,
      entitlements: data.entitlements.entitlements ?? [],
      subscription,
      subscriptionTier: subscription?.planName ?? subscription?.plan?.name ?? null,
      credits: data.credits.balance ?? null,
      usage: data.usage.records ?? data.usage.usage ?? [],
      allowance: allowance.limitCents !== undefined ? {
        entitled: Boolean(allowance.entitled),
        reason: typeof allowance.reason === 'string' ? allowance.reason : null,
        limitCents: allowance.limitCents ?? null,
        usedCents: allowance.usedCents ?? 0,
        remainingCents: allowance.remainingCents ?? null,
        percentUsed: allowance.percentUsed ?? null,
        periodStart: allowance.periodStart ?? null,
        periodEnd: allowance.periodEnd ?? null,
      } : null,
      usageState: data.usageState?.state ?? data.usageState?.usage ?? null,
      aiModes: modes,
      providerCredentialMetadata: data.providerCredentials.credentials ?? [],
      billingCountry: data.region.country ?? null,
      billingCurrency: data.region.currency ?? null,
      sessionExpiresAt: new Date(session.expiresAt).toISOString(),
      authorization: ownDevice ? (ownDevice.isRevoked ? 'revoked' : ownDevice.isAuthorized ? 'authorized' : 'pending') : 'not_registered',
    };
  };

  const updateProfile = async (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Profile details are invalid.');
    const input = value as Record<string, unknown>;
    const enteredDisplayName = typeof input.displayName === 'string' ? input.displayName.trim() : undefined;
    const displayName = enteredDisplayName || undefined;
    const locale = typeof input.locale === 'string' ? input.locale : undefined;
    if (enteredDisplayName !== undefined && enteredDisplayName.length > 100) throw new Error('Display name must be 100 characters or fewer.');
    if (locale !== undefined && !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(locale)) throw new Error('Choose a supported language.');
    if (displayName === undefined && locale === undefined) throw new Error('Add a profile change before saving.');
    const stored = await readStored();
    if (!stored) throw new Error('Sign in to update your VEYRA account.');
    const session = await refreshIfNeeded(stored);
    await request('/api/v1/auth/me', { method: 'PATCH', body: JSON.stringify({ displayName, locale }) }, session.accessToken);
    return refreshAccount();
  };

  const openWebsite = async (destination: unknown) => {
    const paths: Record<string, string> = { account: '/dashboard/settings', billing: '/dashboard/billing', devices: '/dashboard/devices' };
    if (typeof destination !== 'string' || !Object.hasOwn(paths, destination)) throw new Error('Website destination is not available.');
    const url = new URL(paths[destination], websiteUrl);
    await shell.openExternal(url.toString());
    return { opened: true };
  };

  const setAiModes = async (value: unknown) => {
    const validation = validateAiModeSelection(value);
    if (!validation.ok) throw new Error(`Invalid usage-mode combination: ${validation.code}`);
    const stored = await readStored();
    if (!stored) throw new Error('Sign in to change usage modes.');
    const session = await refreshIfNeeded(stored);
    return request<Record<string, any>>(
      '/api/v1/account/ai-modes',
      { method: 'PUT', body: JSON.stringify(value) },
      session.accessToken,
    );
  };

  const handlers: Array<[string, (event: IpcMainInvokeEvent, ...args: any[]) => Promise<unknown>]> = [
    [IPC_CHANNELS.PLATFORM_GET_STATE, async (event) => { assertMainWindow(event); return getState(); }],
    [IPC_CHANNELS.PLATFORM_SIGN_IN, async (event, email, password) => { assertMainWindow(event); return signIn(email, password); }],
    [IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN, async (event) => { assertMainWindow(event); return browserSignIn(); }],
    [IPC_CHANNELS.PLATFORM_CANCEL_BROWSER_SIGN_IN, async (event) => {
      assertMainWindow(event);
      const hadPending = Boolean(cancelBrowserAuth);
      cancelBrowserAuth?.();
      return { cancelled: hadPending || true };
    }],
    [IPC_CHANNELS.PLATFORM_SIGN_OUT, async (event) => { assertMainWindow(event); return signOut(); }],
    [IPC_CHANNELS.PLATFORM_REGISTER_DEVICE, async (event) => { assertMainWindow(event); return registerDevice(); }],
    [IPC_CHANNELS.PLATFORM_REFRESH_ACCOUNT, async (event) => { assertMainWindow(event); return refreshAccount(); }],
    [IPC_CHANNELS.PLATFORM_UPDATE_PROFILE, async (event, profile) => { assertMainWindow(event); return updateProfile(profile); }],
    [IPC_CHANNELS.PLATFORM_SET_AI_MODES, async (event, modes) => { assertMainWindow(event); return setAiModes(modes); }],
    [IPC_CHANNELS.PLATFORM_OPEN_WEBSITE, async (event, destination) => { assertMainWindow(event); return openWebsite(destination); }],
  ];

  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler);
  return () => { for (const [channel] of handlers) ipcMain.removeHandler(channel); };
}
