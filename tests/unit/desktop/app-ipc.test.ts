import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";

vi.mock("electron", () => ({
  app: {
    getVersion: () => "0.5.8-beta.2",
    isPackaged: false,
  },
}));

import { registerAppIpc } from "../../../desktop/ipc/app.ipc";
import type { OnboardingStateStore } from "../../../desktop/services/onboarding-store";
import { IPC_CHANNELS } from "../../../shared/constants/events";
import {
  completeOnboardingRecord,
  createOnboardingRecord,
  normalizeOnboardingRecord,
} from "../../../shared/onboarding/state";

type Handler = (event: unknown, payload?: unknown) => Promise<unknown>;

function makeIpcMain(): { ipcMain: IpcMain; handlers: Map<string, Handler> } {
  const handlers = new Map<string, Handler>();
  const ipcMain = {
    handle: vi.fn((channel: string, handler: Handler) => {
      handlers.set(channel, handler);
    }),
    removeHandler: vi.fn(),
  } as unknown as IpcMain;
  return { ipcMain, handlers };
}

function makeEvent(isDestroyed = false) {
  return { sender: { isDestroyed: () => isDestroyed } };
}

function makeStore(): OnboardingStateStore {
  let record = normalizeOnboardingRecord(undefined).record;
  return {
    read: vi.fn(() => record),
    save: vi.fn((input: unknown) => {
      record = normalizeOnboardingRecord(input).record;
      return record;
    }),
    isComplete: vi.fn(() => Boolean(record.completedAt)),
    clear: vi.fn(),
  };
}

describe("registerAppIpc access and onboarding handlers", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns onboarding progress and access facts", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    const store = makeStore();
    const record = completeOnboardingRecord(createOnboardingRecord());
    store.save(record);
    registerAppIpc(ipcMain, {
      onboardingStore: store,
      getAccessFacts: () => ({
        initialized: true,
        activeProfileId: "profile-1",
        secureStorageAvailable: true,
        updateRequired: false,
      }),
    });

    const snapshot = await handlers.get(IPC_CHANNELS.APP_GET_ACCESS)?.(makeEvent());
    expect(snapshot).toEqual({
      onboarding: record,
      facts: {
        initialized: true,
        activeProfileId: "profile-1",
        secureStorageAvailable: true,
        updateRequired: false,
      },
    });

    const got = await handlers.get(IPC_CHANNELS.APP_ONBOARDING_GET)?.(makeEvent());
    expect(got).toEqual({ record });
  });

  it("normalizes saved onboarding input before persisting", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    const store = makeStore();
    registerAppIpc(ipcMain, { onboardingStore: store });

    await handlers.get(IPC_CHANNELS.APP_ONBOARDING_SAVE)?.(makeEvent(), {
      version: 2,
      step: 1,
      completedSteps: ["welcome"],
      visitedSteps: ["welcome", "account"],
      modes: ["local"],
      authenticated: false,
      startedAt: "2026-12-15T10:00:00.000Z",
      updatedAt: "2026-12-15T10:01:00.000Z",
    });

    expect(store.save).toHaveBeenCalledTimes(1);
    const result = (await handlers.get(IPC_CHANNELS.APP_ONBOARDING_GET)?.(makeEvent())) as {
      record: { step: number; modes: string[] };
    };
    expect(result.record.step).toBe(1);
    expect(result.record.modes).toEqual(["local"]);
  });

  it("rejects non-object onboarding payloads and destroyed senders", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    const store = makeStore();
    registerAppIpc(ipcMain, { onboardingStore: store });
    const save = handlers.get(IPC_CHANNELS.APP_ONBOARDING_SAVE);

    await expect(save?.(makeEvent(), "local")).rejects.toThrow(/must be an object/i);
    await expect(save?.(makeEvent(), null)).rejects.toThrow(/must be an object/i);
    await expect(save?.(makeEvent(), ["local"])).rejects.toThrow(/must be an object/i);
    await expect(save?.(makeEvent(true), {})).rejects.toThrow(/sender/i);
    expect(store.save).not.toHaveBeenCalled();
  });

  it("fails safely when onboarding persistence is unavailable", async () => {
    const { ipcMain, handlers } = makeIpcMain();
    registerAppIpc(ipcMain);

    await expect(
      handlers.get(IPC_CHANNELS.APP_ONBOARDING_SAVE)?.(makeEvent(), {}),
    ).rejects.toThrow(/unavailable/i);
    expect(await handlers.get(IPC_CHANNELS.APP_ONBOARDING_GET)?.(makeEvent())).toEqual({
      record: null,
    });
  });

  it("unregisters every handler it registered", () => {
    const { ipcMain, handlers } = makeIpcMain();
    const dispose = registerAppIpc(ipcMain, { onboardingStore: makeStore() });
    const channels = [...handlers.keys()];
    dispose();
    expect(channels).toContain(IPC_CHANNELS.APP_GET_ACCESS);
    expect(channels).toContain(IPC_CHANNELS.APP_ONBOARDING_GET);
    expect(channels).toContain(IPC_CHANNELS.APP_ONBOARDING_SAVE);
    expect(ipcMain.removeHandler).toHaveBeenCalledTimes(channels.length);
  });
});
