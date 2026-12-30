// The window's tabs: the app's tab strip, with each tab showing what is behind
// it, and a tab dropped on the right edge going beside the center.

import { createContext, useContext, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useCanonicalIssue } from "@multica/core/issues/canonical-id";
import { useCurrentWorkspace } from "@multica/core/paths";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Columns2, Terminal } from "@multica/ui/icons";
import { ContextMenuItem } from "@multica/ui/components/ui/context-menu";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "@multica/views/common/actor-avatar";
import { useT } from "@multica/views/i18n";
import { usePlan } from "@multica/views/projects/plan";
import { TabBar, type TabFrame } from "@/components/tab-bar";
import { splitTabUrl, useActiveGroup, type Tab } from "@/stores/tab-store";
import { useAgentPages } from "../browser/agent-pages";
import { openTerminals, watchTerminals } from "../terminal/terminal-registry";
import { canBeside, issueRefOf } from "./model";
import { closeBeside, putBeside, useBesideTab } from "./frame";
import { goHome } from "./home";

/** What every tab reads, gathered once for the row. */
interface Row {
  wsId: string;
  /** Issues that wait for the viewer. */
  waiting: ReadonlySet<string>;
  /** The agent at work on each issue. */
  working: ReadonlyMap<string, string>;
  besideId: string | null;
}

const RowContext = createContext<Row>({ wsId: "", waiting: new Set(), working: new Map(), besideId: null });

/** The id in `/{workspace}/{page}/{id}`. */
function idOf(url: string, page: string): string {
  const [, , segment, id = ""] = splitTabUrl(url).pathname.split("/");
  return segment === page ? id : "";
}

/** The issue a tab is about, by its UUID. */
function useTabIssue(url: string): string {
  const { wsId } = useContext(RowContext);
  return useCanonicalIssue(wsId, issueRefOf(url) ?? "").canonicalId ?? "";
}

function useTabTerminal(url: string) {
  const id = idOf(url, "terminal");
  const terminals = useSyncExternalStore(watchTerminals, openTerminals);
  return terminals.find((terminal) => terminal.id === id)?.getStatus();
}

function Lead({ tab, fallback }: { tab: Tab; fallback: ReactNode }) {
  const { t } = useT("window");
  const { waiting, working } = useContext(RowContext);
  const issueId = useTabIssue(tab.url);
  const terminal = useTabTerminal(tab.url);
  if (issueId && waiting.has(issueId)) {
    return (
      <span role="img" aria-label={t(($) => $.tab.waiting)} className="flex size-3.5 shrink-0 items-center justify-center">
        <span className="size-2 rounded-full bg-warning" />
      </span>
    );
  }
  if (issueId && working.has(issueId)) {
    return (
      <span role="img" aria-label={t(($) => $.tab.running)} className="flex size-3.5 shrink-0 items-center justify-center">
        <span className="size-3 animate-spin rounded-full border-2 border-success/30 border-t-success motion-reduce:animate-none" />
      </span>
    );
  }
  if (terminal?.phase === "running") {
    return <Terminal role="img" aria-label={t(($) => $.tab.running)} className="size-3.5 shrink-0 text-success" />;
  }
  return fallback;
}

/** The agent holding what the tab shows, and a mark when it is beside. */
function Trail({ tab }: { tab: Tab }) {
  const { t } = useT("window");
  const { wsId, working, besideId } = useContext(RowContext);
  const { data: agents } = useQuery({ ...agentListOptions(wsId), enabled: !!wsId });
  const issueId = useTabIssue(tab.url);
  const terminal = useTabTerminal(tab.url);
  const driver = useAgentPages((state) => state.pages[idOf(tab.url, "browser")]?.driver);
  const holder = terminal?.driver ?? driver;
  const named = holder && !holder.held ? agents?.find((agent) => agent.name === holder.name) : undefined;
  const agentId = working.get(issueId) ?? named?.id ?? terminal?.chat?.agentId;
  const agent = agents?.find((candidate) => candidate.id === agentId);
  return (
    <>
      {agent ? (
        <span role="img" aria-label={t(($) => $.tab.held_by, { agent: agent.name })} className="flex shrink-0">
          <ActorAvatar actorType="agent" actorId={agent.id} size="xs" />
        </span>
      ) : null}
      {besideId === tab.id ? (
        <Columns2 role="img" aria-label={t(($) => $.tab.beside)} className="size-3.5 shrink-0 text-muted-foreground" />
      ) : null}
    </>
  );
}

function Menu({ tab }: { tab: Tab }) {
  const { t } = useT("window");
  const { besideId } = useContext(RowContext);
  if (!canBeside(tab.url)) return null;
  const beside = besideId === tab.id;
  return (
    <ContextMenuItem onClick={() => (beside ? closeBeside() : putBeside(tab.id))}>
      <Columns2 />
      {beside ? t(($) => $.beside.back) : t(($) => $.beside.put)}
    </ContextMenuItem>
  );
}

/** How close to the right edge a dragged tab must be let go, under the tabs. */
const EDGE = 128;
const TABS_BOTTOM = 88;
const onEdge = ({ x, y }: { x: number; y: number }) => x > window.innerWidth - EDGE && y > TABS_BOTTOM;

export function TabRow() {
  const { t } = useT("window");
  const wsId = useCurrentWorkspace()?.id ?? "";
  const plan = usePlan(wsId);
  const { data: tasks } = useQuery({ ...agentTaskSnapshotOptions(wsId), enabled: !!wsId });
  const besideId = useBesideTab()?.id ?? null;
  const group = useActiveGroup();
  // Null: nothing that can go beside is being dragged.
  const [over, setOver] = useState<boolean | null>(null);

  const row = useMemo<Row>(
    () => ({
      wsId,
      waiting: new Set(plan.cards.filter((card) => card.group === "you").map((card) => card.issue.id)),
      working: new Map(
        (tasks ?? []).flatMap((task) => (task.status === "running" && task.issue_id ? [[task.issue_id, task.agent_id] as const] : [])),
      ),
      besideId,
    }),
    [wsId, plan.cards, tasks, besideId],
  );

  const movable = (tabId: string) => {
    const tab = group?.tabs.find((candidate) => candidate.id === tabId);
    return Boolean(tab && canBeside(tab.url));
  };
  const frame: TabFrame = {
    Lead,
    Trail,
    Menu,
    newTab: () => goHome(),
    drag: (tabId, at) => {
      setOver(tabId && movable(tabId) ? onEdge(at) : null);
      return tabId !== null && at.y > TABS_BOTTOM;
    },
    drop: (tabId, at) => {
      if (!movable(tabId) || !onEdge(at)) return false;
      putBeside(tabId);
      return true;
    },
  };

  return (
    <RowContext.Provider value={row}>
      <div
        data-slot="window-tab-row"
        className="flex h-10 w-full shrink-0 items-center px-2 pb-1"
        style={{ WebkitAppRegion: "drag" } as CSSProperties}
      >
        <TabBar frame={frame} />
      </div>
      {over !== null ? (
        <div
          aria-hidden
          data-slot="window-beside-drop"
          className={cn(
            "pointer-events-none fixed right-2 bottom-8 z-40 flex w-32 items-center justify-center rounded-page border-2 border-dashed p-2 text-center text-caption transition-colors duration-100 motion-reduce:transition-none",
            over ? "border-brand bg-brand/10 text-foreground" : "border-border bg-surface-raised/80 text-muted-foreground",
          )}
          style={{ top: TABS_BOTTOM }}
        >
          {t(($) => $.beside.drop)}
        </div>
      ) : null}
    </RowContext.Provider>
  );
}
