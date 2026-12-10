// client/src/components/ui/Badge.tsx

import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

type BadgeVariant = "default" | "success" | "warning" | "danger" | "info" | "brand";

interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  className?: string;
}

const variants: Record<BadgeVariant, string> = {
  default: "border border-line bg-surface-soft text-ink-soft",
  success: "border border-[#cfe9dc] bg-success-surface text-success",
  warning: "border border-[#f0dfb4] bg-warning-surface text-warning",
  danger: "border border-[#f2d3d3] bg-danger-surface text-danger",
  info: "border border-[#d3e4f6] bg-info-surface text-info",
  brand: "border border-brand-line bg-brand-soft text-brand-strong",
};

export function Badge({
  children,
  variant = "default",
  className,
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full",
        "px-2.5 py-1 text-[11px] font-medium leading-none",
        variants[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
