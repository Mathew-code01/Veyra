// client/src/components/layout/PageHeader.tsx

import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

interface PageHeaderProps {
  readonly eyebrow: string;
  readonly title: string;
  readonly description?: string;
  readonly actions?: ReactNode;
  readonly className?: string;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        <p className="veyra-eyebrow">{eyebrow}</p>
        <h1 className="veyra-title mt-2">{title}</h1>
        {description && (
          <p className="veyra-subtitle mt-2 max-w-2xl">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
