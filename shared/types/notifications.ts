export type DesktopNotificationAction = "updates";

export type DesktopNotificationCategory =
  | "update"
  | "security"
  | "account"
  | "interview"
  | "system";

export interface DesktopNotificationRecord {
  readonly id: string;
  readonly dedupeKey: string;
  readonly category: DesktopNotificationCategory;
  readonly title: string;
  readonly body: string;
  readonly createdAt: string;
  readonly read: boolean;
  readonly dismissed: boolean;
  readonly action?: DesktopNotificationAction;
}

export interface DesktopNotificationPreferences {
  readonly desktopEnabled: boolean;
  readonly updateNotifications: boolean;
}

export interface DesktopNotificationSnapshot {
  readonly notifications: readonly DesktopNotificationRecord[];
  readonly unreadCount: number;
  readonly preferences: DesktopNotificationPreferences;
  readonly desktopSupported: boolean;
}
