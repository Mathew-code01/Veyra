// client/src/components/layout/AppShell.tsx

import { useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

interface AppShellProps {
  children: ReactNode;
}

/**
 * The single application shell. The window is the canvas: the sidebar and
 * header stay fixed and only the content region scrolls. There is no nested
 * page frame or second scrollbar.
 */
export function AppShell({ children }: AppShellProps) {
  const location = useLocation();
  const scrollRef = useRef<HTMLElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  }, [location.pathname]);

  return (
    <div className="app-theme-light flex h-screen overflow-hidden bg-canvas text-ink">
      <a
        href="#veyra-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:shadow-lg"
      >
        Skip to content
      </a>

      <Sidebar />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Header />

        <main
          id="veyra-main"
          ref={scrollRef}
          tabIndex={-1}
          className="veyra-scroll min-h-0 flex-1 overflow-y-auto pb-24 outline-none lg:pb-8"
        >
          <div key={location.pathname} className="veyra-enter min-h-full">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
