"use client";

/** The providers the task views need, around the synthetic workspace of `fixtures`. */

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setApiInstance } from "@multica/core/api";
import { createAuthStore, registerAuthStore } from "@multica/core/auth";
import { I18nProvider } from "@multica/core/i18n/react";
import type { LocaleResources, SupportedLocale } from "@multica/core/i18n";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { WSProvider } from "@multica/core/realtime";
import { workspaceKeys } from "@multica/core/workspace/queries";
import { NavigationProvider, type NavigationAdapter } from "../../navigation";
import { DesignCanvasHostProvider, type DesignCanvasHost } from "../../platform/design-canvas";
import { IssueCodeProvider, type IssueCode } from "../../platform/issue-code";
import { PlanHostProvider, type PlanHost } from "../../projects/components/plan/plan-host";
import { WS, type fixtureApi } from "./fixtures";

export const NO_CODE_HOST: IssueCode = {
  useSection: () => null,
  usePullRequest: () => null,
  open: null,
  Tickets: null,
  useRuns: () => null,
  useProofCode: () => null,
  passing: null,
};

const NAVIGATION: NavigationAdapter = {
  push: () => {},
  replace: () => {},
  back: () => {},
  pathname: "/synthetic/issues/ABC-74",
  searchParams: new URLSearchParams(),
  hash: "",
  getShareableUrl: (path) => `https://app.example.com${path}`,
};

const storage = { getItem: () => null, setItem() {}, removeItem() {} };

export function FixtureWorkspace({
  api,
  locale,
  resources,
  host = NO_CODE_HOST,
  planHost = {},
  designCanvasHost = {},
  navigation = NAVIGATION,
  children,
}: {
  api: ReturnType<typeof fixtureApi>;
  locale: SupportedLocale;
  resources: Record<string, LocaleResources>;
  host?: IssueCode;
  planHost?: PlanHost;
  designCanvasHost?: DesignCanvasHost;
  navigation?: NavigationAdapter;
  children: ReactNode;
}) {
  const [{ auth, client }] = useState(() => {
    setApiInstance(api as never);
    const auth = createAuthStore({ api: api as never, storage });
    registerAuthStore(auth);
    auth.setState({ user: { id: "me", name: "Sam", email: "sam@example.com" } as never, isLoading: false });
    usePlanStore.getState().setPipeline(WS, "project-1", "example/shop", "dev, staging, main");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(workspaceKeys.list(), [{ id: WS, slug: "synthetic", name: "Synthetic" }]);
    return { auth, client };
  });
  return (
    <I18nProvider locale={locale} resources={resources}>
      <QueryClientProvider client={client}>
        <WorkspaceSlugProvider slug="synthetic">
          <WSProvider wsUrl="ws://127.0.0.1:9/ws" authStore={auth} storage={storage}>
            <NavigationProvider value={navigation}>
              <IssueCodeProvider value={host}>
                <DesignCanvasHostProvider value={designCanvasHost}>
                  <PlanHostProvider value={planHost}>{children}</PlanHostProvider>
                </DesignCanvasHostProvider>
              </IssueCodeProvider>
            </NavigationProvider>
          </WSProvider>
        </WorkspaceSlugProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}
