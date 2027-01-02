/**
 * The task chat alone, on a scenario held in memory: what a frame has to
 * provide to mount it, and what the screen captures are taken from.
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setApiInstance } from "@multica/core/api";
import { createAuthStore, registerAuthStore } from "@multica/core/auth";
import { I18nProvider } from "@multica/core/i18n/react";
import type { LocaleResources, SupportedLocale } from "@multica/core/i18n";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { setCurrentWorkspace } from "@multica/core/platform";
import { WSContext, type WSContextValue } from "@multica/core/realtime";
import { workspaceListOptions } from "@multica/core/workspace/queries";
import { TooltipProvider } from "@multica/ui/components/ui/tooltip";
import { Toaster } from "sonner";
import { NavigationProvider, type NavigationAdapter } from "../../navigation";
import { TaskChat, type TaskChatProps } from "../task-chat";
import { createBus, createFakeApi, type Bus } from "./fake-api";
import { IDS, type Scenario } from "./fixtures";

export { createFakeApi, createBus } from "./fake-api";
export * from "./fixtures";

const navigation: NavigationAdapter = {
  push: () => {},
  replace: () => {},
  back: () => {},
  pathname: "/demo/issues",
  searchParams: new URLSearchParams(),
  hash: "",
  getShareableUrl: (path: string) => `https://app.example.com${path}`,
};

export function createHarness(scenario: Scenario, bus: Bus = createBus()) {
  const fake = createFakeApi(scenario);
  setApiInstance(fake.api);
  setCurrentWorkspace("demo", IDS.workspace);
  const auth = createAuthStore({ api: fake.api, storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  auth.setState({ user: { id: IDS.me, name: "Robin", email: "robin@example.com" } as never, isLoading: false, status: "authenticated" });
  registerAuthStore(auth);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnWindowFocus: false } } });
  // A workspace route has its list before anything is drawn.
  client.setQueryData(workspaceListOptions().queryKey, fake.answers.listWorkspaces!() as never);
  const ws: WSContextValue = {
    collabUrl: "",
    subscribe: bus.subscribe,
    onReconnect: () => () => {},
    subscribeStatus: () => () => {},
    getStatus: () => "connected" as never,
    subscribeTask: () => () => {},
  };
  function Providers({ locale, resources, children }: { locale: SupportedLocale; resources: Record<string, LocaleResources>; children: ReactNode }) {
    return (
      <I18nProvider locale={locale} resources={resources}>
        <QueryClientProvider client={client}>
          <WSContext value={ws}>
            <WorkspaceSlugProvider slug="demo">
              <NavigationProvider value={navigation}>
                <TooltipProvider>{children}</TooltipProvider>
              </NavigationProvider>
            </WorkspaceSlugProvider>
          </WSContext>
        </QueryClientProvider>
      </I18nProvider>
    );
  }
  return { Providers, client, bus, fake, scenario };
}

export function TaskChatHarness({
  scenario,
  locale,
  resources,
  onReady,
  ...props
}: {
  scenario: Scenario;
  locale: SupportedLocale;
  resources: Record<string, LocaleResources>;
  /** Hands out the bus and the fake server, to play events from outside. */
  onReady?: (harness: ReturnType<typeof createHarness>) => void;
} & Omit<TaskChatProps, "issueId">) {
  const [harness] = useState(() => {
    const created = createHarness(scenario);
    onReady?.(created);
    return created;
  });
  return (
    <harness.Providers locale={locale} resources={resources}>
      <TaskChat issueId={scenario.issue.id} {...props} />
      <Toaster />
    </harness.Providers>
  );
}
