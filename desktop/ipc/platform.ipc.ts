import { app, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import os from 'node:os';
import type { SecureCredentialStore } from '../../core/security/SecureCredentialStore';
import { IPC_CHANNELS } from '../../shared/constants/events';
import type { BackendCompatibility } from '../../shared/types/compatibility';
import type { BrowserSignInStatus } from '../../shared/types/platform';
import { isValidVersion, isVersionOlderThan } from '../../shared/utils/version';
import { validateAiModeSelection } from '../../shared/validation/aiModes';
import { getMainWindow } from '../main/windowManager';

const SESSION_PROFILE = '__veyra_platform__';
const SESSION_PROVIDER = 'veyra-platform-session-v1';
const INSTALLATION_PROVIDER = 'veyra-platform-installation-v1';
const PENDING_BROWSER_AUTH_PROVIDER = 'veyra-platform-browser-auth-v1';
const REQUEST_TIMEOUT_MS = 10_000;
const AUTH_POLL_INTERVAL_MS = 1_500;
const BROWSER_LAUNCH_SLOW_MS = 8_000;
const BROWSER_AUTH_MAX_WAIT_MS = 10 * 60_000;
const COMPATIBILITY_CACHE_TTL_MS = 5 * 60_000;
const COMPATIBILITY_TIMEOUT_MS = 5_000;
const DESKTOP_CLIENT_CAPABILITIES = new Set([
  'desktop-auth-v1',
  'account-v1',
  'device-registration-v1',
]);

interface PlatformUser { id: string; email: string; emailConfirmed: boolean; }
interface PendingBrowserAuth {
  transactionId: string;
  pollSecret: string;
  privateKeyDer: string;
  expiresAt: number;
}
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
  authPollIntervalMs?: number;
  browserLaunchSlowMs?: number;
  browserAuthMaxWaitMs?: number;
}

function configuredWebsiteUrl(value?: string): string {
  const raw = value?.trim() || (!app.isPackaged ? 'http://127.0.0.1:5174' : '');
  if (!raw) throw new Error('VEYRA Website URL is not configured. Set VEYRA_WEBSITE_URL.');
  const url = new URL(raw);
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('VEYRA Website URL must use HTTPS outside local development.');
  return url.toString().replace(/\/$/, '');
}

function configuredBaseUrl(value?: string): string {
  const raw = value?.trim() || (!app.isPackaged ? 'http://127.0.0.1:3000' : '');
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

function isPendingBrowserAuth(value: unknown): value is PendingBrowserAuth {
  if (!value || typeof value !== 'object') return false;
  const attempt = value as Record<string, unknown>;
  return typeof attempt.transactionId === 'string' &&
    /^[0-9a-f-]{36}$/i.test(attempt.transactionId) &&
    typeof attempt.pollSecret === 'string' &&
    /^[A-Za-z0-9_-]{40,128}$/.test(attempt.pollSecret) &&
    typeof attempt.privateKeyDer === 'string' &&
    /^[A-Za-z0-9+/=]+$/.test(attempt.privateKeyDer) &&
    typeof attempt.expiresAt === 'number' &&
    Number.isFinite(attempt.expiresAt);
}

function isTransientAuthRequestError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return true;
  const status = (error as { status?: unknown }).status;
  if (typeof status !== 'number') return true;
  return status === 408 || status === 429 || status >= 500;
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
  let cancelBrowserAuth: (() => void) | undefined;
  let browserSignInInFlight: Promise<{ authenticated: true; user: PlatformUser; deviceId?: string }> | undefined;
  let browserSignInStatus: BrowserSignInStatus | undefined;
  let resumePendingBrowserSignIn: (() => void) | undefined;

  const emitBrowserSignInStatus = (phase: BrowserSignInStatus['phase'], message: string) => {
    browserSignInStatus = { phase, message, updatedAt: new Date().toISOString() };
    const window = getMainWindow();
    if (window && !window.isDestroyed()) {
      window.webContents.send(IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN_STATUS, browserSignInStatus);
    }
  };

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

  const request = async <T>(
    path: string,
    init: RequestInit = {},
    token?: string,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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
    const existing = await store.getDecryptedCredential(SESSION_PROFILE, INSTALLATION_PROVIDER);
    if (existing) return existing;
    const generated = randomUUID();
    await store.storeCredential(SESSION_PROFILE, INSTALLATION_PROVIDER, generated);
    return generated;
  };

  const readPendingBrowserAuth = async (): Promise<PendingBrowserAuth | undefined> => {
    const encoded = await store.getDecryptedCredential(SESSION_PROFILE, PENDING_BROWSER_AUTH_PROVIDER);
    if (!encoded) return undefined;
    try {
      const parsed: unknown = JSON.parse(encoded);
      if (isPendingBrowserAuth(parsed) && parsed.expiresAt > Date.now()) return parsed;
    } catch {
      // Invalid local recovery data is discarded; it is never used to authenticate.
    }
    await store.deleteCredential(SESSION_PROFILE, PENDING_BROWSER_AUTH_PROVIDER);
    return undefined;
  };

  const savePendingBrowserAuth = (attempt: PendingBrowserAuth) =>
    store.storeCredential(SESSION_PROFILE, PENDING_BROWSER_AUTH_PROVIDER, JSON.stringify(attempt));

  const clearPendingBrowserAuth = () =>
    store.deleteCredential(SESSION_PROFILE, PENDING_BROWSER_AUTH_PROVIDER);

  let compatibilityCache: { value: BackendCompatibility; checkedAt: number } | undefined;
  let compatibilityInFlight: Promise<BackendCompatibility> | undefined;

  const getCompatibility = (force = false): Promise<BackendCompatibility> => {
    if (
      !force &&
      compatibilityCache &&
      Date.now() - compatibilityCache.checkedAt < COMPATIBILITY_CACHE_TTL_MS
    ) {
      return Promise.resolve(compatibilityCache.value);
    }
    if (compatibilityInFlight) return compatibilityInFlight;

    const check = (async (): Promise<BackendCompatibility> => {
      const checkedAt = new Date().toISOString();
      try {
        const payload = await request<Record<string, unknown>>(
          '/api/v1/version',
          {},
          undefined,
          COMPATIBILITY_TIMEOUT_MS,
        );
        const apiVersion = typeof payload.apiVersion === 'string' ? payload.apiVersion : undefined;
        const platformVersion = typeof payload.version === 'string' ? payload.version : undefined;
        const rawMinimum = payload.minimumSupportedDesktopVersion;
        const minimumSupportedDesktopVersion = typeof rawMinimum === 'string' ? rawMinimum : undefined;
        const rawRecommended = payload.recommendedDesktopVersion;
        const recommendedDesktopVersion = typeof rawRecommended === 'string' ? rawRecommended : undefined;
        const requiredClientCapabilities = Array.isArray(payload.requiredClientCapabilities)
          ? payload.requiredClientCapabilities.filter((capability): capability is string => typeof capability === 'string')
          : [];
        const rawFeatures = payload.featureFlags;
        const featureFlags: Record<string, boolean> = {};
        if (rawFeatures && typeof rawFeatures === 'object' && !Array.isArray(rawFeatures)) {
          for (const [name, enabled] of Object.entries(rawFeatures)) {
            if (typeof enabled === 'boolean') featureFlags[name] = enabled;
          }
        }
        let state: BackendCompatibility['state'] = 'compatible';
        let message = 'VEYRA Platform is compatible with this Desktop version.';

        if (payload.ok !== true || !apiVersion || !isValidVersion(platformVersion)) {
          state = 'unknown';
          message = 'VEYRA could not verify Desktop compatibility with the Platform.';
        } else if (payload.serviceStatus === 'maintenance') {
          state = 'unavailable';
          message = 'VEYRA Platform is temporarily in maintenance. Local features remain available.';
        } else if (apiVersion !== 'v1') {
          state = 'update-required';
          message = 'This Platform API version is not supported by your VEYRA Desktop. Install the latest Desktop update.';
        } else if (minimumSupportedDesktopVersion && !isValidVersion(minimumSupportedDesktopVersion)) {
          state = 'unknown';
          message = 'VEYRA Platform returned invalid compatibility metadata. Account features remain available for now.';
        } else if (
          minimumSupportedDesktopVersion &&
          isVersionOlderThan(app.getVersion(), minimumSupportedDesktopVersion)
        ) {
          state = 'update-required';
          message = `VEYRA Platform requires Desktop ${minimumSupportedDesktopVersion} or newer. Update VEYRA Desktop to continue using account services.`;
        } else if (requiredClientCapabilities.some((capability) => !DESKTOP_CLIENT_CAPABILITIES.has(capability))) {
          state = 'update-required';
          message = 'VEYRA Platform requires account features that this Desktop version does not support. Install the latest Desktop update.';
        }

        return {
          state,
          apiVersion,
          platformVersion,
          minimumSupportedDesktopVersion,
          recommendedDesktopVersion,
          requiredClientCapabilities,
          featureFlags,
          checkedAt,
          message,
        };
      } catch {
        return {
          state: 'unavailable',
          checkedAt,
          message: 'VEYRA Platform could not be reached. Local features remain available; retry the connection when online.',
        };
      }
    })().then((value) => {
      compatibilityCache = { value, checkedAt: Date.now() };
      return value;
    });
    compatibilityInFlight = check;
    void check.finally(() => {
      if (compatibilityInFlight === check) compatibilityInFlight = undefined;
    }).catch(() => undefined);
    return check;
  };

  const ensureCompatibleClient = async (): Promise<void> => {
    const compatibility = await getCompatibility();
    if (compatibility.state === 'update-required') throw new Error(compatibility.message);
  };

  const refreshIfNeeded = async (session: StoredSession): Promise<StoredSession> => {
    if (session.expiresAt > Date.now() + 60_000) return session;
    const refreshed = await request<{
      accessToken: string; refreshToken: string; expiresIn: number;
    }>('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    const next = {
      ...session,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresAt: Date.now() + Math.max(0, refreshed.expiresIn) * 1000,
    };
    await writeStored(next);
    return next;
  };

  const getState = async () => {
    const session = await readStored();
    if (!session) resumePendingBrowserSignIn?.();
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
    await ensureCompatibleClient();
    if (typeof email !== 'string' || email.length > 320 || !email.includes('@')) throw new Error('Enter a valid email address.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024) throw new Error('Enter a valid password.');
    const result = await request<{
      accessToken: string; refreshToken: string; expiresIn: number; user: unknown;
    }>('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: email.trim(), password }) });
    if (!result.accessToken || !result.refreshToken) throw new Error('Platform did not return a persistent authenticated session.');
    const session: StoredSession = {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresAt: Date.now() + Math.max(0, result.expiresIn) * 1000,
      user: safeUser(result.user),
      installationId: await installationId(),
    };
    await writeStored(session);
    return { authenticated: true, user: session.user, deviceId: session.deviceId };
  };

  const completeExistingBrowserSession = async (
    session: StoredSession,
  ): Promise<{ authenticated: true; user: PlatformUser; deviceId?: string }> => {
    emitBrowserSignInStatus('connecting', 'Checking your existing VEYRA session...');
    let account = await refreshAccount();
    let deviceId = session.deviceId;
    if (account.authorization === 'not_registered') {
      const registered = await registerDevice();
      deviceId = registered.deviceId;
      account = await refreshAccount();
    }
    if (account.authorization !== 'authorized') {
      throw new Error(account.authorization === 'revoked'
        ? 'This Desktop device has been revoked. Remove it from your Website account and register again.'
        : 'Your account session is saved, but this Desktop device is not yet authorized. Retry account connection or check your device limit.');
    }
    emitBrowserSignInStatus('completed', 'Your account is ready.');
    return { authenticated: true, user: account.user, deviceId };
  };

  const runBrowserSignIn = async (
    openBrowser: boolean,
    restoredAttempt?: PendingBrowserAuth,
  ): Promise<{ authenticated: true; user: PlatformUser; deviceId?: string }> => {
    let cancelled = false;
    let cancelWait: (() => void) | undefined;
    let pending: PendingBrowserAuth | undefined;
    cancelBrowserAuth = () => {
      cancelled = true;
      cancelWait?.();
    };

    try {
      if (!store.isSecureStorageAvailable()) {
        throw new Error('OS-backed secure storage is unavailable; sign-in is disabled to protect your session.');
      }
      await ensureCompatibleClient();
      if (cancelled) throw new Error('Sign-in was cancelled. You can try again at any time.');

      const existing = await readStored();
      if (existing && existing.expiresAt > Date.now()) {
        await clearPendingBrowserAuth();
        return await completeExistingBrowserSession(existing);
      }

      emitBrowserSignInStatus('preparing', 'Preparing secure sign-in...');
      pending = restoredAttempt ?? await readPendingBrowserAuth();
      if (!pending) {
        const pollSecret = randomBytes(32).toString('base64url');
        const pair = generateKeyPairSync('x25519');
        const privateKeyDer = pair.privateKey.export({ format: 'der', type: 'pkcs8' });
        const devicePublicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
        const created = await request<{ transactionId: string; expiresAt: string }>('/api/v1/auth/desktop/transactions', {
          method: 'POST',
          body: JSON.stringify({ devicePublicKey, pollSecret }),
        });
        const expiresAt = Date.parse(created.expiresAt);
        if (!/^[0-9a-f-]{36}$/i.test(created.transactionId) || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          throw new Error('VEYRA Platform returned an invalid sign-in request. Please retry.');
        }
        pending = {
          transactionId: created.transactionId,
          pollSecret,
          privateKeyDer: privateKeyDer.toString('base64'),
          expiresAt,
        };
        await savePendingBrowserAuth(pending);
      }
      if (cancelled) throw new Error('Sign-in was cancelled. You can try again at any time.');

      let browserLaunchSettled = !openBrowser;
      let browserLaunchError = false;
      const browserLaunchStartedAt = Date.now();
      let slowBrowserNoticeSent = false;
      if (openBrowser) {
        const authUrl = new URL('/desktop-auth', websiteUrl);
        authUrl.searchParams.set('transactionId', pending.transactionId);
        emitBrowserSignInStatus('opening-browser', 'Opening your browser...');
        void Promise.resolve(shell.openExternal(authUrl.toString())).then(() => {
          browserLaunchSettled = true;
          if (!cancelled) emitBrowserSignInStatus('waiting', 'Waiting for you to sign in...');
        }).catch(() => {
          browserLaunchSettled = true;
          browserLaunchError = true;
        });
      } else {
        emitBrowserSignInStatus('waiting', 'Returning to your pending sign-in...');
      }

      const deadline = Math.min(pending.expiresAt, Date.now() + (options.browserAuthMaxWaitMs ?? BROWSER_AUTH_MAX_WAIT_MS));
      let pollDelay = options.authPollIntervalMs ?? AUTH_POLL_INTERVAL_MS;
      while (Date.now() < deadline) {
        if (cancelled) throw new Error('Sign-in was cancelled. You can try again at any time.');
        if (browserLaunchError) {
          throw new Error('VEYRA could not open your browser. Check your system browser settings and try again.');
        }
        if (
          openBrowser &&
          !browserLaunchSettled &&
          !slowBrowserNoticeSent &&
          Date.now() - browserLaunchStartedAt >= (options.browserLaunchSlowMs ?? BROWSER_LAUNCH_SLOW_MS)
        ) {
          slowBrowserNoticeSent = true;
          emitBrowserSignInStatus('browser-slow', 'The browser is taking longer than expected. You can continue waiting.');
        }

        let status: { status: string };
        try {
          status = await request<{ status: string }>(
            `/api/v1/auth/desktop/transactions/${pending.transactionId}/status`,
            { headers: { 'X-Desktop-Auth-Poll-Secret': pending.pollSecret } },
          );
        } catch (error) {
          if (!isTransientAuthRequestError(error)) throw new Error('This sign-in request is no longer valid. Start a new sign-in in VEYRA Desktop.');
          emitBrowserSignInStatus('waiting', 'Connection interrupted. VEYRA will keep waiting while this sign-in request is valid.');
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              cancelWait = undefined;
              resolve();
            }, Math.min(pollDelay, Math.max(0, deadline - Date.now())));
            cancelWait = () => {
              clearTimeout(timer);
              cancelWait = undefined;
              resolve();
            };
          });
          pollDelay = Math.min(5_000, Math.ceil(pollDelay * 1.5));
          continue;
        }

        if (status.status === 'cancelled') {
          cancelled = true;
          throw new Error('Sign-in was cancelled in the browser.');
        }
        if (status.status === 'expired') {
          throw new Error('This sign-in request expired. Start a new sign-in in VEYRA Desktop.');
        }
        if (status.status === 'consumed') {
          throw new Error('This sign-in request was already used. Start a new sign-in in VEYRA Desktop.');
        }
        if (status.status !== 'authorized') {
          emitBrowserSignInStatus(
            openBrowser && !browserLaunchSettled && slowBrowserNoticeSent ? 'browser-slow' : 'waiting',
            openBrowser && !browserLaunchSettled && slowBrowserNoticeSent
              ? 'The browser is taking longer than expected. You can continue waiting.'
              : 'Waiting for you to sign in...',
          );
        } else {
          emitBrowserSignInStatus('connecting', 'Sign-in completed. Connecting to VEYRA...');
          let exchanged: {
            sessionEnvelope: {
              version: 1;
              ephemeralPublicKey: string;
              iv: string;
              tag: string;
              ciphertext: string;
            };
          };
          try {
            exchanged = await request(
              `/api/v1/auth/desktop/transactions/${pending.transactionId}/exchange`,
              { method: 'POST', headers: { 'X-Desktop-Auth-Poll-Secret': pending.pollSecret } },
            );
          } catch {
            throw new Error('Sign-in returned to VEYRA, but the secure session exchange could not finish. Start a new sign-in.');
          }
          let payload: { accessToken: string; refreshToken: string; expiresAt: number; user: unknown };
          try {
            const envelope = exchanged.sessionEnvelope;
            if (envelope.version !== 1) throw new Error('Unsupported envelope version.');
            const ephemeral = createPublicKey({
              key: Buffer.from(envelope.ephemeralPublicKey, 'base64url'),
              format: 'der',
              type: 'spki',
            });
            const privateKey = createPrivateKey({
              key: Buffer.from(pending.privateKeyDer, 'base64'),
              format: 'der',
              type: 'pkcs8',
            });
            const shared = diffieHellman({ privateKey, publicKey: ephemeral });
            const key = Buffer.from(hkdfSync(
              'sha256',
              shared,
              Buffer.from(pending.transactionId),
              Buffer.from('veyra-desktop-session-v1'),
              32,
            ));
            const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
            decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
            const plaintext = Buffer.concat([
              decipher.update(Buffer.from(envelope.ciphertext, 'base64url')),
              decipher.final(),
            ]).toString('utf8');
            payload = JSON.parse(plaintext) as typeof payload;
            if (
              typeof payload.accessToken !== 'string' ||
              !payload.accessToken ||
              typeof payload.refreshToken !== 'string' ||
              !payload.refreshToken ||
              typeof payload.expiresAt !== 'number' ||
              payload.expiresAt <= Date.now()
            ) {
              throw new Error('Expired session.');
            }
          } catch {
            throw new Error('VEYRA could not verify the encrypted sign-in result. Start a new sign-in.');
          }

          const user = safeUser(payload.user);
          const session: StoredSession = {
            accessToken: payload.accessToken,
            refreshToken: payload.refreshToken,
            expiresAt: payload.expiresAt,
            user,
            installationId: await installationId(),
          };
          await writeStored(session);
          await clearPendingBrowserAuth();
          pending = undefined;

          let identity: { profile: { id: string; email: string } };
          try {
            identity = await request('/api/v1/auth/me', {}, payload.accessToken);
          } catch {
            throw new Error('Your sign-in was saved securely, but VEYRA could not verify the account connection. Check your connection and retry.');
          }
          if (identity.profile.id !== user.id || identity.profile.email.toLowerCase() !== user.email.toLowerCase()) {
            await store.deleteCredential(SESSION_PROFILE, SESSION_PROVIDER);
            throw new Error('The encrypted sign-in account did not match VEYRA Platform. Start a new sign-in.');
          }
          const verifiedUser = safeUser({ ...identity.profile, emailConfirmed: user.emailConfirmed });
          await writeStored({ ...session, user: verifiedUser });

          const registered = await registerDevice();
          const account = await refreshAccount();
          if (account.authorization !== 'authorized') {
            throw new Error(account.authorization === 'revoked'
              ? 'This Desktop device has been revoked. Remove it from your Website account and register again.'
              : 'This device is not yet authorized by VEYRA Platform. Try again or check your device limit.');
          }
          emitBrowserSignInStatus('completed', 'Your account is ready.');
          return { authenticated: true, user: verifiedUser, deviceId: registered.deviceId };
        }

        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            cancelWait = undefined;
            resolve();
          }, Math.min(pollDelay, Math.max(0, deadline - Date.now())));
          cancelWait = () => {
            clearTimeout(timer);
            cancelWait = undefined;
            resolve();
          };
        });
      }
      throw new Error('This sign-in request expired. Start a new sign-in in VEYRA Desktop.');
    } catch (error) {
      const cancelledFlow = cancelled;
      if (pending) {
        try {
          await request(`/api/v1/auth/desktop/transactions/${pending.transactionId}`, {
            method: 'DELETE',
            headers: { 'X-Desktop-Auth-Poll-Secret': pending.pollSecret },
          });
        } catch {
          console.warn('[VEYRA auth] Pending sign-in could not be revoked; it will expire automatically.');
        }
        await clearPendingBrowserAuth();
      }
      emitBrowserSignInStatus(
        cancelledFlow ? 'cancelled' : 'failed',
        cancelledFlow ? 'Sign-in was cancelled. You can retry at any time.' : 'Sign-in could not be completed. Check the message and retry.',
      );
      throw error;
    } finally {
      cancelBrowserAuth = undefined;
    }
  };

  const startBrowserSignIn = (
    openBrowser: boolean,
    restoredAttempt?: PendingBrowserAuth,
  ): Promise<{ authenticated: true; user: PlatformUser; deviceId?: string }> => {
    if (browserSignInInFlight) return browserSignInInFlight;
    const operation = runBrowserSignIn(openBrowser, restoredAttempt);
    browserSignInInFlight = operation;
    void operation.finally(() => {
      if (browserSignInInFlight === operation) browserSignInInFlight = undefined;
    }).catch(() => undefined);
    return operation;
  };

  resumePendingBrowserSignIn = () => {
    if (browserSignInInFlight) return;
    void readPendingBrowserAuth().then((pending) => {
      if (pending && !browserSignInInFlight) {
        void startBrowserSignIn(false, pending).catch(() => undefined);
      }
    }).catch(() => {
      emitBrowserSignInStatus('failed', 'A pending sign-in could not be restored. Start a new sign-in in VEYRA Desktop.');
    });
  };

  const browserSignIn = () => startBrowserSignIn(true);

  const signOut = async () => {
    const session = await readStored();
    try {
      if (session) {
        const current = await refreshIfNeeded(session);
        await request('/api/v1/auth/logout', { method: 'POST' }, current.accessToken);
      }
    } finally {
      store.deleteCredential(SESSION_PROFILE, SESSION_PROVIDER);
    }
    return { authenticated: false };
  };

  const registerDevice = async () => {
    await ensureCompatibleClient();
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
    await ensureCompatibleClient();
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
    return {
      user: safeUser({ id: data.profile.profile?.id, email: data.profile.profile?.email, emailConfirmed: session.user.emailConfirmed }),
      profile: data.profile.profile,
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
    await ensureCompatibleClient();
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
    const paths: Record<string, string> = { account: '/dashboard/settings', billing: '/dashboard/billing' };
    if (typeof destination !== 'string' || !Object.hasOwn(paths, destination)) throw new Error('Website destination is not available.');
    const url = new URL(paths[destination], websiteUrl);
    await shell.openExternal(url.toString());
    return { opened: true };
  };

  const setAiModes = async (value: unknown) => {
    await ensureCompatibleClient();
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
    [IPC_CHANNELS.PLATFORM_GET_COMPATIBILITY, async (event, force) => {
      assertMainWindow(event);
      if (force !== undefined && typeof force !== 'boolean') throw new Error('Invalid compatibility refresh request.');
      return getCompatibility(force === true);
    }],
    [IPC_CHANNELS.PLATFORM_SIGN_IN, async (event, email, password) => { assertMainWindow(event); return signIn(email, password); }],
    [IPC_CHANNELS.PLATFORM_BROWSER_SIGN_IN, async (event) => { assertMainWindow(event); return browserSignIn(); }],
    [IPC_CHANNELS.PLATFORM_GET_BROWSER_SIGN_IN_STATUS, async (event) => { assertMainWindow(event); return browserSignInStatus; }],
    [IPC_CHANNELS.PLATFORM_CANCEL_BROWSER_SIGN_IN, async (event) => {
      assertMainWindow(event);
      const hadPending = Boolean(cancelBrowserAuth);
      cancelBrowserAuth?.();
      return { cancelled: hadPending };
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
