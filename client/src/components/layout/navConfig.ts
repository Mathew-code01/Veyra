// client/src/components/layout/navConfig.ts

import {
  BrainCircuit,
  ClipboardCheck,
  FileText,
  FolderKanban,
  History,
  LayoutDashboard,
  Mic,
  Settings2,
  Sparkles,
  UserRound,
  CircleUserRound,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  readonly label: string;
  readonly path: string;
  readonly icon: LucideIcon;
  readonly description: string;
}

export interface NavGroup {
  readonly label: string;
  readonly items: readonly NavItem[];
}

export const NAV_GROUPS: readonly NavGroup[] = Object.freeze([
  {
    label: "Workspace",
    items: [
      {
        label: "Dashboard",
        path: "/",
        icon: LayoutDashboard,
        description: "Your workspace at a glance",
      },
      {
        label: "Live copilot",
        path: "/live",
        icon: Mic,
        description: "Context and guidance during a live interview",
      },
    ],
  },
  {
    label: "Prepare",
    items: [
      {
        label: "Preparation",
        path: "/preparation",
        icon: Sparkles,
        description: "Build the context your copilot can rely on",
      },
      {
        label: "Practice",
        path: "/practice",
        icon: BrainCircuit,
        description: "Rehearse questions with structured feedback",
      },
      {
        label: "Documents",
        path: "/documents",
        icon: FileText,
        description: "CVs, job descriptions and supporting files",
      },
      {
        label: "Projects",
        path: "/projects",
        icon: FolderKanban,
        description: "Work you can point to with evidence",
      },
    ],
  },
  {
    label: "Record",
    items: [
      {
        label: "Profile",
        path: "/profile",
        icon: UserRound,
        description: "The candidate context used for grounding",
      },
      {
        label: "History",
        path: "/history",
        icon: History,
        description: "Past practice sessions and reviews",
      },
      {
        label: "Assessments",
        path: "/assessments",
        icon: ClipboardCheck,
        description: "Readiness signals across your practice",
      },
      {
        label: "Account",
        path: "/account",
        icon: CircleUserRound,
        description: "Plan, devices and authorization",
      },
    ],
  },
]);

export const SETTINGS_NAV: NavItem = {
  label: "Settings",
  path: "/settings",
  icon: Settings2,
  description: "AI providers, privacy and updates",
};

const PAGE_META: Readonly<Record<string, { label: string; description: string }>> = {
  "/interview/setup": {
    label: "Practice setup",
    description: "Choose the format and focus of your next rehearsal",
  },
  "/ai-setup": {
    label: "AI setup",
    description: "Review local capabilities and model packages",
  },
  "/settings": {
    label: "Settings",
    description: "Providers, privacy, permissions and updates",
  },
};

export function getPageMeta(pathname: string): { label: string; description: string } {
  if (PAGE_META[pathname]) return PAGE_META[pathname];
  if (pathname.startsWith("/history/")) {
    return { label: "Session review", description: "Revisit feedback and evidence from a past session" };
  }
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (pathname === item.path) {
        return { label: item.label, description: item.description };
      }
    }
  }
  return { label: "Workspace", description: "VEYRA interview studio" };
}
