/** Mounting the Pipeline and Inbox pages in tests, over the synthetic workspace. */

import type { ReactNode } from "react";
import { render, type RenderResult } from "@testing-library/react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { vi, type Mock } from "vitest";
import type { SupportedLocale } from "@multica/core/i18n";
import { getTestResources } from "./i18n";
import { pagesApi, pagesData, type PagesOptions, type PagesState } from "../window/pages-fixture";
import type { PlanHost } from "../projects/components/plan/plan-host";
import { FixtureWorkspace } from "../window/task-view/fixture-workspace";

/** jsdom lays nothing out: give the scrolling boxes a size to virtualize in. */
export function layOut() {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 1200 });
}

interface Mounted extends RenderResult {
  data: ReturnType<typeof pagesData>;
  api: ReturnType<typeof pagesApi>["api"];
  /** What lives on the server: change it, then invalidate. */
  state: PagesState;
  push: Mock<(path: string) => void>;
  replace: Mock<(path: string) => void>;
  client: () => QueryClient;
}

export function mountPage(
  page: ReactNode,
  {
    overrides,
    state: initial,
    locale = "en",
    search = "",
    planHost,
    ...options
  }: PagesOptions & {
    overrides?: Record<string, (...args: never[]) => unknown>;
    state?: Partial<PagesState>;
    locale?: SupportedLocale;
    /** The query part of the address. */
    search?: string;
    /** What the desktop app adds: merging, above all. */
    planHost?: PlanHost;
  } = {},
): Mounted {
  const data = pagesData(options);
  const { api, state } = pagesApi(data, overrides, initial);
  const push = vi.fn<(path: string) => void>();
  const replace = vi.fn<(path: string) => void>();
  let client!: QueryClient;
  function Probe() {
    client = useQueryClient();
    return null;
  }
  const view = render(
    <FixtureWorkspace
      api={api}
      locale={locale}
      planHost={planHost}
      resources={getTestResources(locale)}
      navigation={{
        push,
        replace,
        back: vi.fn(),
        pathname: "/synthetic/page",
        searchParams: new URLSearchParams(search),
        hash: "",
        getShareableUrl: (path) => `https://app.example.com${path}`,
      }}
    >
      <Probe />
      {page}
    </FixtureWorkspace>,
  );
  return { ...view, data, api, state, push, replace, client: () => client };
}
