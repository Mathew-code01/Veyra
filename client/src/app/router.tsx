import { Navigate, createBrowserRouter, createHashRouter, useNavigate } from "react-router-dom";

import { useAccess } from "@/app/access";
import { AccessDenied } from "@/components/feedback/AccessDenied";
import { AppShell } from "@/components/layout/AppShell";
import { PageContainer } from "@/components/layout/PageContainer";
import { LoadingState } from "@/components/common/LoadingState";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/common/EmptyState";

import { Dashboard } from "@/pages/Dashboard/Dashboard";
import { Documents } from "@/pages/Documents/Documents";
import { Experience } from "@/pages/Profile/Experience";
import { Preparation } from "@/pages/Preparation/Preparation";
import { Profile } from "@/pages/Profile/Profile";
import { Projects } from "@/pages/Projects/Projects";
import { Skills } from "@/pages/Profile/Skills";
import { Stories } from "@/pages/Stories/Stories";
import { Settings } from "@/pages/Settings/Settings";
import { AiSetupPage } from "@/pages/Settings/AiSetupPage";
import { History } from "@/pages/History/History";
import { SessionDetails } from "@/pages/History/SessionDetails";
import { InterviewSetup } from "@/pages/InterviewSetup/InterviewSetup";
import { LiveInterview } from "@/pages/LiveInterview/LiveInterview";
import { QuestionPractice } from "@/pages/Preparation/QuestionPractice";
import { CopilotOverlay } from "@/features/overlay/CopilotOverlay";
import { Account } from "@/pages/Account/Account";
import { Onboarding } from "@/pages/Onboarding/Onboarding";
import { Assessments } from "@/pages/Assessments/Assessments";
import { Compass } from "lucide-react";
import { Link } from "react-router-dom";

import brandMark from "@/assets/veyra-mark.svg";
import type { RouteFeature } from "@/app/accessPolicy";

function WorkspaceBoot({ label = "Opening your workspace…" }: { readonly label?: string }) {
  return (
    <div
      className="grid min-h-screen place-items-center bg-canvas px-6 text-ink-soft"
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-col items-center gap-4">
        <img src={brandMark} alt="" className="h-10 w-10" />
        <div className="text-center">
          <p className="text-sm font-medium text-ink">VEYRA</p>
          <p className="mt-1 text-xs text-ink-faint">{label}</p>
        </div>
      </div>
    </div>
  );
}

/**
 * Root entry: resumes setup or opens the workspace.
 *
 * Local-first: an account is not required to use local features. Only first-run
 * setup completion decides between the wizard and the workspace.
 */
function EntryGate() {
  const { loading, onboarding } = useAccess();

  if (loading) return <WorkspaceBoot label="Checking your local setup…" />;
  if (!onboarding.completedAt) return <Onboarding />;
  return (
    <AppShell>
      <Dashboard />
    </AppShell>
  );
}

function RouteGate({
  feature,
  children,
}: {
  readonly feature: RouteFeature;
  readonly children: React.ReactNode;
}) {
  const { loading, can } = useAccess();

  if (loading) {
    return (
      <PageContainer>
        <LoadingState label="Checking workspace access…" rows={4} />
      </PageContainer>
    );
  }

  const decision = can(feature);
  if (!decision.allowed) return <AccessDenied decision={decision} />;
  return <>{children}</>;
}

function Guarded({
  feature,
  children,
}: {
  readonly feature: RouteFeature;
  readonly children: React.ReactNode;
}) {
  return (
    <AppShell>
      <RouteGate feature={feature}>{children}</RouteGate>
    </AppShell>
  );
}

/**
 * `/ai-setup` remains a valid address. During first-time setup it resumes the
 * wizard at the AI step; after setup it opens the hardware and local-model
 * management page so Settings can return here without restarting onboarding.
 */
function AiSetupRoute() {
  const { loading, onboarding } = useAccess();
  const navigate = useNavigate();
  if (loading) return <WorkspaceBoot label="Opening AI setup…" />;
  if (!onboarding.completedAt) return <Navigate to="/" replace />;
  return (
    <AppShell>
      <AiSetupPage onOpenAiSettings={() => navigate("/settings?section=ai")} />
    </AppShell>
  );
}

function NotFound() {
  return (
    <PageContainer className="flex min-h-[60vh] items-center justify-center">
      <EmptyState
        icon={Compass}
        title="This page does not exist"
        description="The address may be outdated. Return to the dashboard or open settings to continue."
        action={
          <Link to="/">
            <Button size="sm">Back to dashboard</Button>
          </Link>
        }
      />
    </PageContainer>
  );
}

const applicationRoutes = [
  { path: "/", element: <EntryGate /> },
  {
    path: "/preparation",
    element: (
      <Guarded feature="workspace">
        <Preparation />
      </Guarded>
    ),
  },
  {
    path: "/interview/setup",
    element: (
      <Guarded feature="practice">
        <InterviewSetup />
      </Guarded>
    ),
  },
  {
    path: "/practice",
    element: (
      <Guarded feature="practice">
        <QuestionPractice />
      </Guarded>
    ),
  },
  {
    path: "/live",
    element: (
      <Guarded feature="live">
        <LiveInterview />
      </Guarded>
    ),
  },
  {
    path: "/documents",
    element: (
      <Guarded feature="documents">
        <Documents />
      </Guarded>
    ),
  },
  {
    path: "/profile",
    element: (
      <Guarded feature="profile">
        <Profile />
      </Guarded>
    ),
  },
  {
    path: "/profile/experience",
    element: (
      <Guarded feature="profile">
        <Experience />
      </Guarded>
    ),
  },
  {
    path: "/profile/skills",
    element: (
      <Guarded feature="profile">
        <Skills />
      </Guarded>
    ),
  },
  {
    path: "/projects",
    element: (
      <Guarded feature="profile">
        <Projects />
      </Guarded>
    ),
  },
  {
    path: "/stories",
    element: (
      <Guarded feature="profile">
        <Stories />
      </Guarded>
    ),
  },
  {
    path: "/history",
    element: (
      <Guarded feature="assessments">
        <History />
      </Guarded>
    ),
  },
  {
    path: "/history/:sessionId",
    element: (
      <Guarded feature="assessments">
        <SessionDetails />
      </Guarded>
    ),
  },
  {
    path: "/assessments",
    element: (
      <Guarded feature="assessments">
        <Assessments />
      </Guarded>
    ),
  },
  { path: "/analytics", element: <Navigate to="/assessments" replace /> },
  {
    path: "/settings",
    element: (
      <AppShell>
        <Settings />
      </AppShell>
    ),
  },
  { path: "/ai-setup", element: <AiSetupRoute /> },
  {
    path: "/account",
    element: (
      <AppShell>
        <Account />
      </AppShell>
    ),
  },
  { path: "/overlay", element: <CopilotOverlay /> },
  {
    path: "*",
    element: (
      <AppShell>
        <NotFound />
      </AppShell>
    ),
  },
];

const isOverlay = window.location.hash.startsWith("#/overlay");

/*
 * The packaged app loads the renderer from `file://…/app.asar/client/dist/
 * index.html`. A browser-history router reads that URL's pathname, which
 * matches no route, so the installed build rendered React Router's default
 * error page instead of the workspace. Hash routing keeps the same routes and
 * links working from a file URL; the dev server keeps normal history routing.
 */
const isFileProtocol = window.location.protocol === "file:";

export const router = isOverlay
  ? createHashRouter([{ path: "/overlay", element: <CopilotOverlay /> }])
  : isFileProtocol
    ? createHashRouter(applicationRoutes)
    : createBrowserRouter(applicationRoutes);
