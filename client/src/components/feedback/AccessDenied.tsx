// client/src/components/feedback/AccessDenied.tsx

import { ArrowRight, Compass, LockKeyhole } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { AccessDecision } from "@/app/accessPolicy";

interface AccessDeniedProps {
  readonly decision: AccessDecision;
}

/**
 * Friendly route denial with a clear resolution path. Used for setup/profile
 * prerequisites; local features are never hidden behind an account wall.
 */
export function AccessDenied({ decision }: AccessDeniedProps) {
  const navigate = useNavigate();
  const resolution = decision.resolution;

  const resolve = () => {
    if (!resolution) return;
    if (resolution.to === ".") {
      window.location.reload();
      return;
    }
    navigate(resolution.to);
  };

  return (
    <PageContainer className="flex min-h-[60vh] items-center justify-center">
      <Card className="w-full max-w-lg p-7">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-soft text-brand-strong">
          <LockKeyhole size={20} />
        </span>
        <p className="veyra-eyebrow mt-5">Not available yet</p>
        <h1 className="veyra-title mt-2 text-2xl">
          {decision.title ?? "This page is not ready yet"}
        </h1>
        <p className="veyra-subtitle mt-2">
          {decision.message ??
            "Finish the prerequisite step first. Nothing has been changed or lost."}
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          {resolution && (
            <Button onClick={resolve}>
              {resolution.label} <ArrowRight size={15} />
            </Button>
          )}
          <Link to="/settings?section=ai">
            <Button variant="outline">
              <Compass size={15} /> Open settings
            </Button>
          </Link>
        </div>
      </Card>
    </PageContainer>
  );
}
