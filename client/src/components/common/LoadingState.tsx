// client/src/components/common/LoadingState.tsx

import { cn } from "@/lib/cn";

interface LoadingStateProps {
  readonly label?: string;
  readonly rows?: number;
  readonly className?: string;
}

export function LoadingState({
  label = "Loading…",
  rows = 3,
  className,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn("space-y-3", className)}
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: Math.max(1, rows) }).map((_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="veyra-skeleton h-14 rounded-xl"
        />
      ))}
    </div>
  );
}
