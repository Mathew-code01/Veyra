import { useEffect, useState } from "react";
import { Bell, Check, ExternalLink, X } from "lucide-react";
import { useNavigate } from "react-router-dom";

import type { DesktopNotificationSnapshot } from "../../../../shared/types/notifications";

const emptySnapshot: DesktopNotificationSnapshot = {
  notifications: [],
  unreadCount: 0,
  preferences: { desktopEnabled: true, updateNotifications: true },
  desktopSupported: false,
};

export function NotificationCenterPopover() {
  const navigate = useNavigate();
  const [snapshot, setSnapshot] = useState(emptySnapshot);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const notifications = window.veyra?.notifications;
    const unsubscribeChange = notifications?.onChange((nextSnapshot) => {
      if (active) setSnapshot(nextSnapshot);
    });
    const unsubscribeAction = notifications?.onAction((action) => {
      if (!active) return;
      setOpen(false);
      if (action === "updates") navigate("/settings?section=updates");
    });
    void notifications?.getState().then((nextSnapshot) => {
      if (active) setSnapshot(nextSnapshot);
    }).catch(() => {
      if (active) setError("Notifications are temporarily unavailable.");
    });

    return () => {
      active = false;
      unsubscribeChange?.();
      unsubscribeAction?.();
    };
  }, [navigate]);

  const toggleOpen = () => {
    const willOpen = !open;
    setOpen(willOpen);
    setError("");
    if (willOpen && snapshot.unreadCount > 0) {
      void window.veyra?.notifications?.markAllRead().then(setSnapshot).catch(() => {
        setError("We couldn't update the notification status. Try again.");
      });
    }
  };

  const openNotification = async (id: string) => {
    try {
      const result = await window.veyra?.notifications?.open(id);
      if (!result?.success) setError(result?.error ?? "This notification is no longer available.");
    } catch {
      setError("We couldn't open this notification. Try again.");
    }
  };

  const dismissNotification = async (id: string) => {
    try {
      const result = await window.veyra?.notifications?.dismiss(id);
      if (!result?.success) setError(result?.error ?? "This notification could not be dismissed.");
    } catch {
      setError("We couldn't dismiss this notification. Try again.");
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notifications${snapshot.unreadCount ? `, ${snapshot.unreadCount} unread` : ""}`}
        aria-expanded={open}
        aria-controls="veyra-notification-panel"
        onClick={toggleOpen}
        className="relative flex h-9 w-9 items-center justify-center rounded-[10px] border border-line bg-surface text-ink-soft transition-colors hover:bg-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <Bell size={16} />
        {snapshot.unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-indigo-600 px-1 text-[9px] font-bold text-white" aria-hidden="true">
            {snapshot.unreadCount > 9 ? "9+" : snapshot.unreadCount}
          </span>
        )}
      </button>

      {open && (
        <section
          id="veyra-notification-panel"
          aria-label="Notification centre"
          className="absolute right-0 top-[calc(100%+10px)] z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Notifications</h2>
              <p className="text-[11px] text-ink-faint">Recent important activity</p>
            </div>
            {snapshot.unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void window.veyra?.notifications?.markAllRead().then(setSnapshot).catch(() => setError("We couldn't update the notification status. Try again."))}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-brand-strong hover:bg-muted"
              >
                <Check size={12} /> Mark read
              </button>
            )}
          </header>
          {error && <p role="alert" className="border-b border-line bg-danger-surface px-4 py-2 text-xs text-danger">{error}</p>}
          {snapshot.notifications.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-ink-faint">You’re all caught up. Important updates will appear here.</p>
          ) : (
            <ul className="max-h-[min(60vh,28rem)] overflow-y-auto divide-y divide-line">
              {snapshot.notifications.map((notification) => (
                <li key={notification.id} className={`relative px-4 py-3 ${notification.read ? "" : "bg-indigo-50/50"}`}>
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => void openNotification(notification.id)}
                      className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <span className="block text-xs font-semibold text-ink">{notification.title}</span>
                      <span className="mt-1 block text-[11px] leading-4 text-ink-soft">{notification.body}</span>
                      <span className="mt-1.5 block text-[10px] text-ink-faint">
                        {new Date(notification.createdAt).toLocaleString()}
                        {notification.dismissed ? " · Dismissed" : ""}
                      </span>
                    </button>
                    {notification.action && !notification.dismissed && (
                      <button
                        type="button"
                        onClick={() => void openNotification(notification.id)}
                        className="rounded p-1 text-ink-faint hover:bg-muted hover:text-ink"
                        aria-label="View update details"
                      >
                        <ExternalLink size={14} />
                      </button>
                    )}
                    {!notification.dismissed && (
                      <button
                        type="button"
                        onClick={() => void dismissNotification(notification.id)}
                        className="rounded p-1 text-ink-faint hover:bg-muted hover:text-ink"
                        aria-label={`Dismiss ${notification.title}`}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!snapshot.preferences.desktopEnabled && (
            <p className="border-t border-line px-4 py-2 text-[11px] text-ink-faint">
              Desktop notifications are off. Important activity remains available here.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
