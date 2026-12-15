// client/src/components/layout/PageContainer.tsx

import type { ReactNode } from "react";

interface PageContainerProps {
  children: ReactNode;

  className?: string;
}

/**
 * Horizontal rhythm for pages rendered inside the single AppShell scroll
 * region. It deliberately adds no frame, card or scrollbar of its own.
 */
export function PageContainer({
  children,
  className = "",
}: PageContainerProps) {
  return (
    <div
      data-page-container
      className={`mx-auto w-full max-w-[1600px] px-5 py-6 sm:px-7 sm:py-7 ${className}`}
    >
      {children}
    </div>
  );
}
