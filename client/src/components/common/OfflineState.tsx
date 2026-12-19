// client/src/components/common/OfflineState.tsx

import { CloudOff } from "lucide-react";

import { cn } from "@/lib/cn";

interface OfflineStateProps {
  readonly title?: string;
  readonly description?: string;
  readonly className?: string;
}

export function OfflineState({
  title = "Cloud features are unavailable right now",
  description =
    "Local practice, saved sessions and documents on this device remain available. Cloud actions should be retried when the connection returns.",
  className,
}: OfflineStateProps) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-3 rounded-xl border border-[#f0dfb4] bg-warning-surface p-4",
        className,
      )}
    >
      <CloudOff size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
      <div>
        <p className="text-xs font-semibold text-[#7d5200]">{title}</p>
        <p className="mt-1 text-xs leading-5 text-[#8b610f]">{description}</p>
      </div>
    </div>
  );
}
