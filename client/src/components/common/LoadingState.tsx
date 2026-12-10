// client/src/components/common/LoadingState.tsx

import { LoaderCircle } from "lucide-react";

import { cn } from "@/lib/cn";

interface LoadingStateProps {
  readonly label?: string;
  readonly rows?: number;
  readonly compact?: boolean;
  readonly className?: string;
}

export function LoadingState({
  label = "Loading…",
  rows = 0,
  compact = false,
  className,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl bg-surface-soft",
        compact ? "px-4 py-6" : "px-5 py-10",
        className,
      )}
    >
      <LoaderCircle
        size={17}
        aria-hidden="true"
        className="animate-spin text-brand motion-reduce:animate-none"
      />
      <span className="text-xs font-medium text-ink-soft">{label}</span>
      {rows > 0 && (
        <div className="mt-1 w-full space-y-2" aria-hidden="true">
          {Array.from({ length: rows }, (_, index) => (
            <div
              key={index}
              className="h-12 animate-pulse rounded-lg border border-line bg-surface motion-reduce:animate-none"
            />
          ))}
        </div>
      )}
    </div>
  );
}
