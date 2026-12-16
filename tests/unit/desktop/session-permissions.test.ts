import { describe, expect, it, vi } from "vitest";
import type { Session } from "electron";

import {
  configureSessionPermissions,
  isRendererPermissionAllowed,
} from "../../../desktop/main/sessionPermissions";

type RequestHandler = (
  webContents: { isDestroyed(): boolean; getURL(): string },
  permission: string,
  callback: (granted: boolean) => void,
) => void;

type CheckHandler = (
  webContents: { isDestroyed(): boolean; getURL(): string } | null,
  permission: string,
  requestingOrigin: string,
) => boolean;

function install(isTrustedUrl: (url: string) => boolean = (url) => url === "file:///app/index.html") {
  let request: RequestHandler | undefined;
  let check: CheckHandler | undefined;
  const session = {
    setPermissionRequestHandler: vi.fn((handler: RequestHandler | null) => {
      request = handler ?? undefined;
    }),
    setPermissionCheckHandler: vi.fn((handler: CheckHandler | null) => {
      check = handler ?? undefined;
    }),
  } as unknown as Session;

  configureSessionPermissions(session, isTrustedUrl);
  return {
    session,
    request: request!,
    check: check!,
  };
}

function webContents(url: string, destroyed = false) {
  return { isDestroyed: () => destroyed, getURL: () => url };
}

describe("renderer session permission policy", () => {
  it("allows only benign permissions", () => {
    expect(isRendererPermissionAllowed("fullscreen")).toBe(true);
    expect(isRendererPermissionAllowed("clipboard-sanitized-write")).toBe(true);
    for (const denied of [
      "media",
      "microphone",
      "camera",
      "display-capture",
      "geolocation",
      "midi",
      "midiSysex",
      "notifications",
      "openExternal",
      "clipboard-read",
      "unknown-permission",
    ]) {
      expect(isRendererPermissionAllowed(denied), denied).toBe(false);
    }
  });

  it("grants harmless permissions only to the trusted renderer", () => {
    const { request, check } = install();

    let granted: boolean | undefined;
    request(webContents("file:///app/index.html"), "fullscreen", (value) => {
      granted = value;
    });
    expect(granted).toBe(true);

    for (const permission of ["media", "microphone", "display-capture", "notifications"]) {
      granted = undefined;
      request(webContents("file:///app/index.html"), permission, (value) => {
        granted = value;
      });
      expect(granted, permission).toBe(false);
    }

    granted = undefined;
    request(webContents("https://evil.example/"), "fullscreen", (value) => {
      granted = value;
    });
    expect(granted).toBe(false);

    granted = undefined;
    request(webContents("file:///app/index.html", true), "fullscreen", (value) => {
      granted = value;
    });
    expect(granted).toBe(false);

    expect(check(webContents("file:///app/index.html"), "fullscreen", "file:///app/index.html")).toBe(true);
    expect(check(webContents("file:///app/index.html"), "media", "file:///app/index.html")).toBe(false);
    expect(check(null, "fullscreen", "https://evil.example/")).toBe(false);
    expect(check(webContents("file:///app/index.html", true), "fullscreen", "file:///app/index.html")).toBe(false);
  });

  it("denies when URL validation throws or the handlers fail", () => {
    const { request, check } = install(() => {
      throw new Error("bad url");
    });
    let granted: boolean | undefined;
    request(webContents("anything"), "fullscreen", (value) => {
      granted = value;
    });
    expect(granted).toBe(false);
    expect(check(webContents("anything"), "fullscreen", "")).toBe(false);

    const throwingRequest = install();
    // Simulate a throwing webContents API instead of a throwing handler.
    expect(() =>
      throwingRequest.request(
        {
          isDestroyed: () => {
            throw new Error("destroyed check failed");
          },
          getURL: () => "file:///app/index.html",
        },
        "fullscreen",
        (value) => {
          granted = value;
        },
      ),
    ).not.toThrow();
    expect(granted).toBe(false);
  });
});
