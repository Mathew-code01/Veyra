// client/src/components/ui/Skeleton.tsx

import { cn } from "@/lib/cn";

export function Skeleton({
  className,
  round = false,
}: {
  className?: string;
  round?: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse bg-muted motion-reduce:animate-none",
        round ? "rounded-full" : "rounded-lg",
        className,
      )}
    />
  );
}
