// client/src/components/layout/AppShell.tsx

import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const { pathname } = useLocation();

  return (
    <div className="app-theme-light flex min-h-screen bg-background text-foreground">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <Header />

        <div className="min-h-0 flex-1 overflow-y-auto pb-24 lg:pb-0">
          <div key={pathname} className="veyra-view-enter mx-auto w-full max-w-[1600px]">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
