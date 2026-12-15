// client/src/components/common/ErrorState.tsx

import { useState } from "react";
import { ChevronDown, CircleAlert, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { friendlyErrorMessage, technicalDetails } from "@/lib/errors";

interface ErrorStateProps {
  readonly title?: string;
  readonly error?: unknown;
  readonly message?: string;
  readonly fallback?: string;
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
  readonly className?: string;
  readonly compact?: boolean;
}

/**
 * Friendly error block with retry and an explicit technical-details
 * disclosure. Raw errors are never rendered outside the disclosure and are
 * redacted before display.
 */
export function ErrorState({
  title = "Something went wrong",
  error,
  message,
  fallback = "VEYRA could not complete that action. Try again.",
  onRetry,
  retryLabel = "Try again",
  className,
  compact = false,
}: ErrorStateProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const friendly = message ?? friendlyErrorMessage(error, fallback);
  const details = technicalDetails(error);

  return (
    <div
      role="alert"
      className={cn(
        "rounded-xl border border-danger/25 bg-danger-surface/70 text-danger",
        compact ? "p-3" : "p-4",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{title}</p>
          <p className="mt-1 text-xs leading-5 text-ink-soft">{friendly}</p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onRetry && (
              <Button size="sm" variant="outline" onClick={onRetry}>
                <RefreshCw size={13} /> {retryLabel}
              </Button>
            )}
            {details && (
              <button
                type="button"
                onClick={() => setDetailsOpen((open) => !open)}
                aria-expanded={detailsOpen}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-soft hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                <ChevronDown
                  size={13}
                  className={cn("transition-transform motion-reduce:transition-none", detailsOpen && "rotate-180")}
                />
                {detailsOpen ? "Hide technical details" : "Technical details"}
              </button>
            )}
          </div>

          {details && detailsOpen && (
            <pre className="veyra-enter mt-2 max-h-48 overflow-auto rounded-lg border border-line bg-surface p-3 text-[11px] leading-5 whitespace-pre-wrap break-words text-ink-soft">
              {details}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
