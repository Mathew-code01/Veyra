import { RouterProvider } from "react-router-dom";

import { AccessProvider } from "./access";
import { ErrorBoundary } from "./ErrorBoundary";
import { Providers } from "./providers";
import { router } from "./router";

export function App() {
  return (
    <ErrorBoundary>
      <Providers>
        <AccessProvider>
          <RouterProvider router={router} />
        </AccessProvider>
      </Providers>
    </ErrorBoundary>
  );
}
