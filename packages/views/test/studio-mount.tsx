// What the tests of the Studio frame stand their pieces in.

import type { ReactNode } from "react";
import type { RenderResult } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { NavigationProvider } from "../navigation";
import { renderWithI18n } from "./i18n";

export function mountInWorkspace(
  node: ReactNode,
  seed?: (qc: QueryClient) => void,
): RenderResult & { qc: QueryClient } {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  seed?.(qc);
  const nav = {
    push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(), hash: "",
    getShareableUrl: (p: string) => p, openInNewTab: vi.fn(),
  };
  const view = renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>{node}</NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return { ...view, qc };
}
