// client/src/components/layout/Sidebar.tsx

import {

  FileText,
  FolderKanban,
  History,
  Mic,
  BrainCircuit,
  LayoutDashboard,
  Settings,
  Sparkles,
  UserRound,
  CircleUserRound,
  ClipboardCheck,
  PanelLeftClose,
} from "lucide-react";

import { NavLink } from "react-router-dom";

import { cn } from "@/lib/cn";

const navigation = [
  {
    label: "Dashboard",
    path: "/",
    icon: LayoutDashboard,
  },
  {
    label: "Preparation",
    path: "/preparation",
    icon: Sparkles,
  },
  {
    label: "Practice",
    path: "/practice",
    icon: BrainCircuit,
  },
  {
    label: "Live copilot",
    path: "/live",
    icon: Mic,

  },
  {
    label: "Documents",
    path: "/documents",
    icon: FileText,
  },
  {
    label: "Projects",
    path: "/projects",
    icon: FolderKanban,
  },
  {
    label: "Profile",
    path: "/profile",
    icon: UserRound,
  },
  {
    label: "History",
    path: "/history",
    icon: History,
  },
  { label: "Assessments", path: "/assessments", icon: ClipboardCheck },
  { label: "Account", path: "/account", icon: CircleUserRound },
];

export function Sidebar() {
  return (
    <>
    <aside className="hidden h-screen w-[224px] shrink-0 flex-col border-r border-[#e8e9ed] bg-[#fbfbfc] lg:flex">
      <div className="flex h-[68px] items-center gap-3 border-b border-[#ececf0] px-5">
        <img src="./veyra-mark.svg" alt="" className="h-8 w-8 shrink-0" />

        <div>
          <p className="text-[14px] font-semibold tracking-[-0.02em] text-[#20212a]">VEYRA</p>

          <p className="text-[10px] tracking-[0.04em] text-[#858690]">INTERVIEW STUDIO</p>
        </div>
      </div>

      <div className="px-5 pb-2 pt-6 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#a0a1a9]">Workspace</div>
      <nav className="flex-1 space-y-1 px-3">
        {navigation.map((item) => {
          const Icon = item.icon;

          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.path === "/"}
              className={({ isActive }) =>
                cn(
                  "group relative flex h-10 items-center gap-3 rounded-[10px] px-3",
                  "text-[13px] font-medium transition-colors duration-150",
                  isActive
                    ? "bg-[#efedff] text-[#543fc0]"
                    : "text-[#737580] hover:bg-[#f0f0f3] hover:text-[#282932]",
                )
              }
            >
              <Icon size={17} />

              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-[#ececf0] p-3">
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            cn(
              "flex h-10 items-center gap-3 rounded-[10px] px-3",
              "text-[13px] font-medium transition-colors duration-150",
              isActive
                ? "bg-[#efedff] text-[#543fc0]"
                : "text-[#737580] hover:bg-[#f0f0f3] hover:text-[#282932]",
            )
          }
        >
          <Settings size={17} />

          <span>Settings</span>
        </NavLink>
      </div>
    </aside>
    <nav aria-label="Primary navigation" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-[#e8e9ed] bg-[#fbfbfc]/95 px-1 pb-[env(safe-area-inset-bottom)] pt-2 backdrop-blur lg:hidden">
      {navigation.filter((item) => ["/", "/practice", "/assessments", "/live", "/history", "/account"].includes(item.path)).map((item) => {
        const Icon = item.icon;
        const mobileLabel = item.label === "Assessments" ? "Assess" : item.label;
        return <NavLink key={item.path} to={item.path} end={item.path === "/"} aria-label={item.label} className={({ isActive }) => cn("flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[10px] font-medium", isActive ? "text-indigo-800" : "text-slate-500")}>
          <Icon size={18} /><span className="max-w-full truncate">{mobileLabel}</span>
        </NavLink>;
      })}
    </nav>
    </>
  );
}
