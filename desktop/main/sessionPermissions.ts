// desktop/main/sessionPermissions.ts
//
// Deny-by-default Chromium permission policy for the VEYRA desktop renderer.
//
// The renderer is local application code, but Chromium's default permission
// request behaviour would otherwise approve microphone, camera, display-capture
// and other sensitive requests without an explicit policy. VEYRA performs
// capture through its own main-process IPC and OS permission checks, so the
// renderer only needs benign window/clipboard permissions.

import type { Session } from "electron";

const ALLOWED_RENDERER_PERMISSIONS: ReadonlySet<string> = new Set([
  "fullscreen",
  "clipboard-sanitized-write",
]);

const DEFAULT_AUDIO_GRANT_TTL_MS = 2 * 60 * 1000;

interface PermissionDetailsLike {
  readonly mediaTypes?: readonly string[];
}

/**
 * Deny-by-default gate for microphone (getUserMedia audio) access.
 *
 * Capture is initiated by a user action in the trusted renderer, which asks
 * the main process to arm this gate for its own webContents. Chromium's media
 * permission request is approved only while the gate is armed for the exact
 * requesting webContents, only for audio (never video), and only for the
 * trusted renderer origin. The grant expires automatically and is disarmed
 * when capture stops or the sender is destroyed.
 */
export class RendererMediaPermissionGate {
  private readonly audioGrants = new Map<number, number>();

  private readonly defaultTtlMs: number;

  public constructor(defaultTtlMs: number = DEFAULT_AUDIO_GRANT_TTL_MS) {
    this.defaultTtlMs = Math.max(1_000, Math.floor(defaultTtlMs));
  }

  public armAudio(webContentsId: number, ttlMs?: number): void {
    if (!Number.isInteger(webContentsId) || webContentsId <= 0) return;
    const ttl = Math.max(1_000, Math.floor(ttlMs ?? this.defaultTtlMs));
    this.audioGrants.set(webContentsId, Date.now() + ttl);
  }

  public disarmAudio(webContentsId: number): void {
    this.audioGrants.delete(webContentsId);
  }

  public isAudioGranted(webContentsId: number, now: number = Date.now()): boolean {
    if (!Number.isInteger(webContentsId) || webContentsId <= 0) return false;
    const expiresAt = this.audioGrants.get(webContentsId);
    if (expiresAt === undefined) return false;
    if (expiresAt <= now) {
      this.audioGrants.delete(webContentsId);
      return false;
    }
    return true;
  }

  public clear(): void {
    this.audioGrants.clear();
  }
}

/** Shared application gate wired by windowManager and audio IPC. */
export const rendererMediaPermissionGate = new RendererMediaPermissionGate();

function isAudioOnlyMediaPermission(
  permission: string,
  details: PermissionDetailsLike | undefined,
): boolean {
  if (permission === "audioCapture" || permission === "microphone") {
    return true;
  }
  if (permission !== "media") {
    return false;
  }
  const mediaTypes = details?.mediaTypes;
  if (!Array.isArray(mediaTypes) || mediaTypes.length === 0) {
    return false;
  }
  // Audio only: a request that includes video (or any unknown capture type)
  // is never approved by this gate.
  return mediaTypes.every((type) => type === "audio");
}

export function isRendererPermissionAllowed(permission: string): boolean {
  return ALLOWED_RENDERER_PERMISSIONS.has(permission);
}

/**
 * Install permission handlers on the main window session. Requests are granted
 * only when the requesting page is the trusted VEYRA renderer and either:
 *
 * - the permission is on the small benign allowlist, or
 * - it is an audio-only media request for a webContents whose explicit
 *   microphone grant has been armed by main-process audio IPC.
 *
 * Camera, display-capture, geolocation, midi and all other sensitive
 * permissions are always denied at the Chromium boundary.
 */
export function configureSessionPermissions(
  session: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">,
  isTrustedRendererUrl: (url: string) => boolean,
  mediaGate: RendererMediaPermissionGate = rendererMediaPermissionGate,
): void {
  const isTrusted = (url: string | undefined): boolean => {
    if (!url) return false;
    try {
      return isTrustedRendererUrl(url);
    } catch {
      return false;
    }
  };

  const isTrustedSender = (
    webContents: { isDestroyed(): boolean; getURL(): string; id?: number } | null,
  ): boolean => {
    if (!webContents || webContents.isDestroyed()) return false;
    return isTrusted(webContents.getURL());
  };

  const isAllowedFor = (
    webContents: { isDestroyed(): boolean; getURL(): string; id?: number } | null,
    permission: string,
    details: PermissionDetailsLike | undefined,
  ): boolean => {
    if (!isTrustedSender(webContents)) return false;
    if (isRendererPermissionAllowed(permission)) return true;
    const id = webContents?.id;
    return (
      typeof id === "number" &&
      isAudioOnlyMediaPermission(permission, details) &&
      mediaGate.isAudioGranted(id)
    );
  };

  session.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      try {
        callback(
          isAllowedFor(
            webContents as { isDestroyed(): boolean; getURL(): string; id?: number },
            permission,
            details as PermissionDetailsLike | undefined,
          ),
        );
      } catch {
        callback(false);
      }
    },
  );

  session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    try {
      const url = requestingOrigin || webContents?.getURL();
      if (!webContents || webContents.isDestroyed() || !isTrusted(url)) return false;
      if (isRendererPermissionAllowed(permission)) return true;
      const id = (webContents as { id?: number }).id;
      return (
        typeof id === "number" &&
        isAudioOnlyMediaPermission(permission, details as PermissionDetailsLike | undefined) &&
        mediaGate.isAudioGranted(id)
      );
    } catch {
      return false;
    }
  });
}
