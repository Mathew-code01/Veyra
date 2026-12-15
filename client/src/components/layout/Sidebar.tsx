// client/src/components/layout/Sidebar.tsx

import { useEffect, useMemo, useState } from "react";
import {
  CircleCheck,
  CircleDashed,
  CircleUserRound,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
} from "lucide-react";
import { NavLink } from "react-router-dom";

import brandMark from "@/assets/veyra-mark.svg";
import { cn } from "@/lib/cn";

import { NAV_GROUPS, SETTINGS_NAV } from "./navConfig";

const COLLAPSE_KEY = "veyra.sidebar.collapsed";

interface AccountSummary {
  readonly email?: string;
  readonly ready: boolean;
  readonly mode?: string;
}

const MOBILE_PATHS = ["/", "/practice", "/live", "/history", "/account", "/settings"];

function navItemClass(active: boolean, collapsed: boolean) {
  return cn(
    "group relative flex h-9 w-full items-center rounded-[10px] text-[13px] font-medium",
    "transition-[background-color,color] duration-150",
    collapsed ? "justify-center px-0" : "gap-3 px-3",
    active
      ? "bg-brand-soft text-brand-strong"
      : "text-ink-soft hover:bg-muted hover:text-ink",
  );
}

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(COLLAPSE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [account, setAccount] = useState<AccountSummary>({ ready: false });

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, String(collapsed));
    } catch {
      // Collapsing is a preference; it must not break navigation.
    }
  }, [collapsed]);

  useEffect(() => {
    let active = true;
    void (async () => {
      let email: string | undefined;
      let mode: string | undefined;
      let ready = false;
      try {
        if (window.veyra?.platform?.getState) {
          const state = await window.veyra.platform.getState();
          email = state.user?.email ?? undefined;
          ready = Boolean(state.authenticated);
        }
      } catch {
        // The account row falls back to a local-workspace label.
      }
      try {
        if (window.veyra?.providers?.getStatus) {
          const result = await window.veyra.providers.getStatus();
          if (result.success && result.data) {
            mode = result.data.executionMode;
            ready = ready || result.data.providers.some((provider) => provider.configured);
          }
        }
      } catch {
        // Provider status is supplementary to navigation.
      }
      if (active) setAccount({ email, mode, ready });
    })();
    return () => {
      active = false;
    };
  }, []);

  const footerLabel = useMemo(() => {
    if (account.email) return account.email;
    if (account.mode) return `${account.mode} workspace`;
    return "Local workspace";
  }, [account]);

  const mobileItems = useMemo(() => {
    const all = [...NAV_GROUPS.flatMap((group) => group.items), SETTINGS_NAV];
    return MOBILE_PATHS.map((path) => all.find((item) => item.path === path)).filter(
      (item): item is (typeof all)[number] => Boolean(item),
    );
  }, []);

  return (
    <>
      <aside
        aria-label="Primary"
        className={cn(
          "hidden h-screen shrink-0 flex-col border-r border-line bg-surface lg:flex",
          "transition-[width] duration-200",
          collapsed ? "w-[76px]" : "w-[232px]",
        )}
      >
        <div
          className={cn(
            "flex h-[68px] shrink-0 items-center border-b border-line",
            collapsed ? "justify-center px-3" : "gap-3 px-5",
          )}
        >
          <img src={brandMark} alt="" className="h-8 w-8 shrink-0" />
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-[14px] font-semibold tracking-[-0.02em] text-ink">VEYRA</p>
              <p className="text-[10px] tracking-[0.04em] text-ink-faint">INTERVIEW STUDIO</p>
            </div>
          )}
        </div>

        <nav className="veyra-scrollbar-none min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-3">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="mb-3 last:mb-0">
              {!collapsed && (
                <p className="mb-1 px-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-ink-faint">
                  {group.label}
                </p>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      end={item.path === "/"}
                      title={collapsed ? item.label : item.description}
                      aria-label={collapsed ? item.label : undefined}
                      className={({ isActive }) => navItemClass(isActive, collapsed)}
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-brand"
                            />
                          )}
                          <Icon size={17} className="shrink-0" />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-line p-2.5">
          <NavLink
            to={SETTINGS_NAV.path}
            title={collapsed ? SETTINGS_NAV.label : SETTINGS_NAV.description}
            aria-label={collapsed ? SETTINGS_NAV.label : undefined}
            className={({ isActive }) => navItemClass(isActive, collapsed)}
          >
            <Settings2 size={17} className="shrink-0" />
            {!collapsed && <span>Settings</span>}
          </NavLink>

          <button
            type="button"
            onClick={() => setCollapsed((current) => !current)}
            className={cn(
              "mt-1 flex h-8 w-full items-center rounded-[10px] text-[12px] font-medium text-ink-faint",
              "transition-colors hover:bg-muted hover:text-ink-soft",
              collapsed ? "justify-center" : "gap-3 px-3",
            )}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            title={collapsed ? "Expand navigation" : "Collapse navigation"}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            {!collapsed && <span>Collapse</span>}
          </button>

          <NavLink
            to="/account"
            className={cn(
              "mt-2 flex items-center rounded-xl border border-line bg-surface-soft transition-colors hover:border-line-strong",
              collapsed ? "justify-center p-2" : "gap-2.5 px-2.5 py-1.5",
            )}
            title={account.email ?? "Account and devices"}
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft text-[12px] font-semibold text-brand-strong">
              {account.email ? account.email.slice(0, 1).toUpperCase() : <CircleUserRound size={16} />}
            </span>
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-medium text-ink">{footerLabel}</span>
                <span className="mt-0.5 flex items-center gap-1 text-[10px] text-ink-faint">
                  {account.ready ? (
                    <CircleCheck size={10} className="text-success" />
                  ) : (
                    <CircleDashed size={10} />
                  )}
                  {account.ready ? "Desktop connected" : "Local-first"}
                </span>
              </span>
            )}
          </NavLink>
        </div>
      </aside>

      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-line bg-surface/95 px-1 pb-[env(safe-area-inset-bottom)] pt-1.5 backdrop-blur lg:hidden"
      >
        {mobileItems.map((item) => {
          const Icon = item.icon;
          const mobileLabel =
            item.label === "Assessments"
              ? "Assess"
              : item.label === "Live copilot"
                ? "Live"
                : item.label;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.path === "/"}
              aria-label={item.label}
              className={({ isActive }) =>
                cn(
                  "flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[10px] font-medium",
                  isActive ? "text-brand-strong" : "text-ink-faint",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      "grid h-6 w-10 place-items-center rounded-full transition-colors",
                      isActive ? "bg-brand-soft" : "bg-transparent",
                    )}
                  >
                    <Icon size={17} />
                  </span>
                  <span className="max-w-full truncate">{mobileLabel}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>
    </>
  );
}
