import { randomUUID } from "node:crypto";

import type {
  DesktopNotificationAction,
  DesktopNotificationCategory,
  DesktopNotificationPreferences,
  DesktopNotificationRecord,
  DesktopNotificationSnapshot,
} from "../../shared/types/notifications";

const HISTORY_KEY = "history";
const PREFERENCES_KEY = "preferences";
const MAX_HISTORY = 50;

export interface NotificationCenterStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

export interface NotificationCenterWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
  isFocused(): boolean;
  webContents: {
    send(channel: string, payload: unknown): void;
  };
}

export interface NotificationCenterOptions {
  readonly store: NotificationCenterStore;
  readonly getWindow: () => NotificationCenterWindow | null;
  readonly isDesktopNotificationSupported: () => boolean;
  readonly showDesktopNotification: (
    title: string,
    body: string,
    onClick: () => void,
  ) => void;
  readonly onChange: (snapshot: DesktopNotificationSnapshot) => void;
  readonly onAction: (
    notificationId: string,
    action: DesktopNotificationAction,
  ) => void;
  readonly now?: () => Date;
  readonly createId?: () => string;
};

export interface PublishNotificationRequest {
  readonly dedupeKey: string;
  readonly category: DesktopNotificationCategory;
  readonly title: string;
  readonly body: string;
  readonly action?: DesktopNotificationAction;
}

const DEFAULT_PREFERENCES: DesktopNotificationPreferences = {
  desktopEnabled: true,
  updateNotifications: true,
};

export class NotificationCenter {
  public constructor(private readonly options: NotificationCenterOptions) {}

  public getSnapshot(): DesktopNotificationSnapshot {
    const notifications = this.readHistory();
    return {
      notifications,
      unreadCount: notifications.filter(
        (notification) => !notification.read && !notification.dismissed,
      ).length,
      preferences: this.readPreferences(),
      desktopSupported: this.options.isDesktopNotificationSupported(),
    };
  }

  public publish(
    request: PublishNotificationRequest,
  ): DesktopNotificationRecord | undefined {
    if (!this.isValidRequest(request)) return undefined;

    const history = this.readHistory();
    const existing = history.find(
      (notification) => notification.dedupeKey === request.dedupeKey,
    );
    if (existing) return existing;

    const notification: DesktopNotificationRecord = {
      id: this.options.createId?.() ?? randomUUID(),
      dedupeKey: request.dedupeKey,
      category: request.category,
      title: request.title,
      body: request.body,
      createdAt: (this.options.now?.() ?? new Date()).toISOString(),
      read: false,
      dismissed: false,
      ...(request.action ? { action: request.action } : {}),
    };

    this.options.store.set(
      HISTORY_KEY,
      [notification, ...history].slice(0, MAX_HISTORY),
    );
    this.broadcast();
    this.maybeShowDesktopNotification(notification);
    return notification;
  }

  public dismiss(notificationId: string): boolean {
    const history = this.readHistory();
    let changed = false;
    const updated = history.map((notification) => {
      if (notification.id !== notificationId || notification.dismissed) {
        return notification;
      }
      changed = true;
      return { ...notification, dismissed: true, read: true };
    });
    if (changed) {
      this.options.store.set(HISTORY_KEY, updated);
      this.broadcast();
    }
    return changed;
  }

  public markAllRead(): void {
    const history = this.readHistory();
    if (!history.some((notification) => !notification.read)) return;
    this.options.store.set(
      HISTORY_KEY,
      history.map((notification) => ({ ...notification, read: true })),
    );
    this.broadcast();
  }

  public setPreferences(
    preferences: DesktopNotificationPreferences,
  ): DesktopNotificationSnapshot {
    const normalized = {
      desktopEnabled: preferences.desktopEnabled === true,
      updateNotifications: preferences.updateNotifications === true,
    };
    this.options.store.set(PREFERENCES_KEY, normalized);
    this.broadcast();
    return this.getSnapshot();
  }

  public open(notificationId: string): boolean {
    const notification = this.readHistory().find(
      (item) => item.id === notificationId && !item.dismissed,
    );
    if (!notification) return false;
    this.markAsRead(notificationId);
    if (notification.action) {
      this.options.onAction(notification.id, notification.action);
    }
    return true;
  }

  public publishUpdateReady(version: string): DesktopNotificationRecord | undefined {
    return this.publish({
      dedupeKey: `update-downloaded:${version}`,
      category: "update",
      title: "VEYRA update downloaded",
      body: `Version ${version} is ready. Restart VEYRA when convenient to install it.`,
      action: "updates",
    });
  }

  public publishUpdateFailure(
    version: string,
    stage: "check" | "download" | "install",
    message: string,
  ): DesktopNotificationRecord | undefined {
    const title =
      stage === "check"
        ? "VEYRA couldn't check for an update"
        : stage === "download"
          ? "VEYRA couldn't download the update"
          : "VEYRA couldn't start the update installer";
    return this.publish({
      dedupeKey: `update-failed:${version}:${stage}`,
      category: "update",
      title,
      body: message,
      action: "updates",
    });
  }

  private markAsRead(notificationId: string): void {
    const history = this.readHistory();
    const updated = history.map((notification) =>
      notification.id === notificationId
        ? { ...notification, read: true }
        : notification,
    );
    this.options.store.set(HISTORY_KEY, updated);
    this.broadcast();
  }

  private readHistory(): DesktopNotificationRecord[] {
    const stored = this.options.store.get<unknown>(HISTORY_KEY, []);
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((item): item is DesktopNotificationRecord => this.isRecord(item))
      .slice(0, MAX_HISTORY);
  }

  private readPreferences(): DesktopNotificationPreferences {
    const stored = this.options.store.get<unknown>(
      PREFERENCES_KEY,
      DEFAULT_PREFERENCES,
    );
    if (
      !stored ||
      typeof stored !== "object" ||
      !("desktopEnabled" in stored) ||
      !("updateNotifications" in stored)
    ) {
      return DEFAULT_PREFERENCES;
    }
    return {
      desktopEnabled: stored.desktopEnabled === true,
      updateNotifications: stored.updateNotifications === true,
    };
  }

  private isRecord(value: unknown): value is DesktopNotificationRecord {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<DesktopNotificationRecord>;
    return (
      typeof item.id === "string" &&
      typeof item.dedupeKey === "string" &&
      typeof item.title === "string" &&
      typeof item.body === "string" &&
      typeof item.createdAt === "string" &&
      typeof item.read === "boolean" &&
      typeof item.dismissed === "boolean" &&
      (item.category === "update" ||
        item.category === "security" ||
        item.category === "account" ||
        item.category === "interview" ||
        item.category === "system") &&
      (item.action === undefined || item.action === "updates")
    );
  }

  private isValidRequest(
    request: PublishNotificationRequest,
  ): boolean {
    return (
      request.dedupeKey.trim().length > 0 &&
      request.dedupeKey.length <= 160 &&
      request.title.trim().length > 0 &&
      request.title.length <= 120 &&
      request.body.trim().length > 0 &&
      request.body.length <= 500
    );
  }

  private maybeShowDesktopNotification(
    notification: DesktopNotificationRecord,
  ): void {
    const preferences = this.readPreferences();
    if (!preferences.desktopEnabled) return;
    if (notification.category === "update" && !preferences.updateNotifications) {
      return;
    }
    if (!this.options.isDesktopNotificationSupported()) return;
    const window = this.options.getWindow();
    const isForeground = Boolean(
      window &&
        !window.isDestroyed() &&
        window.isVisible() &&
        !window.isMinimized() &&
        window.isFocused(),
    );
    if (isForeground) return;

    try {
      this.options.showDesktopNotification(
        notification.title,
        notification.body,
        () => this.open(notification.id),
      );
    } catch (error) {
      console.error("[VEYRA notifications] Native notification failed.", error);
    }
  }

  private broadcast(): void {
    this.options.onChange(this.getSnapshot());
  }
}
