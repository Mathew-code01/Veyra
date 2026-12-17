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

export function isRendererPermissionAllowed(permission: string): boolean {
  return ALLOWED_RENDERER_PERMISSIONS.has(permission);
}

/**
 * Install permission handlers on the main window session. Requests are granted
 * only when the requesting page is the trusted VEYRA renderer and the
 * permission is on the small benign allowlist. Sensitive permissions
 * (microphone, camera, display-capture, geolocation, midi, ...) are always
 * denied at the Chromium boundary.
 */
export function configureSessionPermissions(
  session: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">,
  isTrustedRendererUrl: (url: string) => boolean,
): void {
  const isTrusted = (url: string | undefined): boolean => {
    if (!url) return false;
    try {
      return isTrustedRendererUrl(url);
    } catch {
      return false;
    }
  };

  session.setPermissionRequestHandler((webContents, permission, callback) => {
    try {
      if (webContents.isDestroyed()) {
        callback(false);
        return;
      }
      callback(isTrusted(webContents.getURL()) && isRendererPermissionAllowed(permission));
    } catch {
      callback(false);
    }
  });

  session.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    try {
      if (webContents && webContents.isDestroyed()) return false;
      const url = requestingOrigin || webContents?.getURL();
      return isTrusted(url) && isRendererPermissionAllowed(permission);
    } catch {
      return false;
    }
  });
}
