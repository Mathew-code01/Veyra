// client/src/components/common/ErrorState.tsx

import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

interface ErrorStateProps {
  readonly message: string;
  readonly title?: string;
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
  readonly busy?: boolean;
  readonly secondary?: ReactNode;
  readonly compact?: boolean;
  readonly className?: string;
}

export function ErrorState({
  message,
  title = "Something could not be loaded",
  onRetry,
  retryLabel = "Retry",
  busy = false,
  secondary,
  compact = false,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-xl border border-[#f2d3d3] bg-danger-surface",
        compact ? "px-3 py-2.5" : "p-4",
        className,
      )}
    >
      <CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-[#8f2f2f]">{title}</p>
        <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-[#9b4444]">
          {message}
        </p>
        {(onRetry || secondary) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onRetry && (
              <Button size="sm" variant="outline" loading={busy} onClick={onRetry}>
                {retryLabel}
              </Button>
            )}
            {secondary}
          </div>
        )}
      </div>
    </div>
  );
}
