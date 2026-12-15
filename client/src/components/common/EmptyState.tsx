// client/src/components/common/EmptyState.tsx

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

interface EmptyStateProps {
  readonly icon?: LucideIcon;
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
  readonly className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "rounded-xl border border-dashed border-line bg-surface-soft px-5 py-9 text-center",
        className,
      )}
    >
      {Icon && (
        <span className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-brand-soft text-brand-strong">
          <Icon size={19} />
        </span>
      )}
      <p className="mt-3 text-sm font-semibold text-ink">{title}</p>
      <p className="mx-auto mt-1.5 max-w-sm text-xs leading-5 text-ink-soft">
        {description}
      </p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
