// The open tools of the project on screen: terminals, web pages, files and
// changes. Pages are never tabs, so this is all there is to open and close.
// It sits in the header of the page; without one, on a row above the middle.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQuery } from "@tanstack/react-query";
import { useCurrentWorkspace } from "@multica/core/paths";
import { agentListOptions } from "@multica/core/workspace/queries";
import { ArrowLeft, Columns2, Folder, GitBranch, Globe, Plus, RotateCcw, Terminal, X } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@multica/ui/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "@multica/views/common/actor-avatar";
import { useT } from "@multica/views/i18n";
import { ResourceLeadingVisual, useTabPresentation, useToolSlots } from "@multica/views/layout";
import { MoveTabMenu, useForgetGoneProjects } from "@/components/project-tabs";
import { useActiveGroup, useTabStore, type Tab } from "@/stores/tab-store";
import { isToolUrl, pageSessionOf } from "@/stores/window-tabs";
import { useAgentPages } from "../browser/agent-pages";
import { openBrowser, openDiffs } from "../shared/open-tab";
import { TerminalMenu } from "../terminal/terminal-menu";
import { openTerminals, watchTerminals } from "../terminal/terminal-registry";
import { closeBeside, putBeside, useBesideTab } from "./frame";
import { canBeside } from "./model";

/** Cmd+T and the menu bar open the list of what can be opened. */
export const NEW_TOOL_EVENT = "multica:new-tool";

/** A header gives this much to its own title and actions, and a tool this much. */
const HEADER_ROOM = 500;
const CHIP_ROOM = 148;
/** How close to the right edge a dragged tool is let go to go beside. */
const EDGE = 128;

const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** The id in `/{workspace}/{page}/{id}`. */
function idOf(url: string, page: string): string {
  const [, , segment, id = ""] = url.split(/[?#]/, 1)[0]!.split("/");
  return segment === page ? id : "";
}

/** The name of a tool, and what is going on in it. */
function useTool(tab: Tab) {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const { visual, title, titleResolved } = useTabPresentation(tab.url, tab.title, { fetch: true });
  const terminals = useSyncExternalStore(watchTerminals, openTerminals);
  const status = terminals.find((terminal) => terminal.id === idOf(tab.url, "terminal"))?.getStatus();
  const driver = useAgentPages((state) => state.pages[idOf(tab.url, "browser")]?.driver);
  const holder = status?.driver ?? driver;
  const { data: agents } = useQuery({ ...agentListOptions(wsId), enabled: !!wsId && !!holder });
  const agent = holder && !holder.held ? agents?.find((candidate) => candidate.name === holder.name) : undefined;
  const name = status?.label || title;

  // Kept for the next start, before the terminal or the page is back.
  useEffect(() => {
    if (titleResolved && tab.title !== name) useTabStore.getState().updateTab(tab.id, { title: name });
  }, [titleResolved, name, tab.id, tab.title]);

  return { visual, name, agent, running: status?.phase === "running" };
}

function Marks({ agentName, agentId, running, unseen, beside }: {
  agentName?: string;
  agentId?: string;
  running: boolean;
  unseen: boolean;
  beside: boolean;
}) {
  const { t } = useT("window");
  return (
    <>
      {agentId ? (
        <span role="img" aria-label={t(($) => $.tab.held_by, { agent: agentName })} className="flex shrink-0">
          <ActorAvatar actorType="agent" actorId={agentId} size="xs" profileLink={false} />
        </span>
      ) : null}
      {running ? (
        <span role="img" aria-label={t(($) => $.tab.running)} className="size-1.5 shrink-0 rounded-full bg-success" />
      ) : null}
      {unseen ? (
        <span role="img" aria-label={t(($) => $.strip.unseen)} className="size-1.5 shrink-0 rounded-full bg-brand" />
      ) : null}
      {beside ? (
        <Columns2 role="img" aria-label={t(($) => $.tab.beside)} className="size-3.5 shrink-0 text-muted-foreground" />
      ) : null}
    </>
  );
}

function Chip({ tab, active, beside }: { tab: Tab; active: boolean; beside: boolean }) {
  const { t } = useT("window");
  const { t: tSettings } = useT("settings");
  const { visual, name, agent, running } = useTool(tab);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tab.id });
  const store = useTabStore.getState;
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            ref={setNodeRef}
            data-tool={tab.id}
            data-active={active || undefined}
            className={cn(
              "group/tool flex h-7 min-w-0 max-w-48 items-center rounded-md",
              active ? "bg-surface-selected text-foreground" : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
              isDragging && "opacity-60",
            )}
            style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 20 : undefined }}
          />
        }
      >
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-current={active ? "true" : undefined}
          onClick={() => store().setActiveTab(tab.id)}
          onAuxClick={(event) => {
            if (event.button !== 1 || tab.pinned) return;
            event.preventDefault();
            store().closeTab(tab.id);
          }}
          className="flex h-full min-w-0 items-center gap-1.5 rounded-md pr-1 pl-2 text-caption focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
        >
          <ResourceLeadingVisual visual={visual} />
          <span className="min-w-0 truncate">{name}</span>
          <Marks agentId={agent?.id} agentName={agent?.name} running={running} unseen={!!tab.unseen} beside={beside} />
        </button>
        {tab.pinned ? (
          <span className="w-1.5 shrink-0" />
        ) : (
          <button
            type="button"
            aria-label={t(($) => $.strip.close, { name })}
            onClick={() => store().closeTab(tab.id)}
            className={cn(
              "mr-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-foreground/10 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid",
              !active && "opacity-0 group-hover/tool:opacity-100 [@media(hover:none)]:opacity-100",
            )}
          >
            <X aria-hidden className="size-3" />
          </button>
        )}
      </ContextMenuTrigger>
      <ContextMenuContent>
        {canBeside(tab.url) ? (
          <ContextMenuItem onClick={() => (beside ? closeBeside() : putBeside(tab.id))}>
            <Columns2 />
            {beside ? t(($) => $.beside.back) : t(($) => $.beside.put)}
          </ContextMenuItem>
        ) : null}
        <MoveTabMenu tabId={tab.id} />
        <ContextMenuItem onClick={() => store().togglePin(tab.id)}>
          {tab.pinned ? tSettings(($) => $.desktop.tab_bar.unpin) : tSettings(($) => $.desktop.tab_bar.pin)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => store().closeTab(tab.id)}>{tSettings(($) => $.desktop.tab_bar.close)}</ContextMenuItem>
        <ContextMenuItem onClick={() => store().closeOtherTabs(tab.id)}>
          {tSettings(($) => $.desktop.tab_bar.close_others)}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A tool that found no room, in the list of the others. */
function Hidden({ tab }: { tab: Tab }) {
  const { t } = useT("window");
  const { visual, name, agent, running } = useTool(tab);
  return (
    <div className="flex items-center gap-0.5">
      <DropdownMenuItem className="min-w-0 flex-1" onClick={() => useTabStore.getState().setActiveTab(tab.id)}>
        <ResourceLeadingVisual visual={visual} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Marks agentId={agent?.id} agentName={agent?.name} running={running} unseen={!!tab.unseen} beside={false} />
      </DropdownMenuItem>
      <IconButton
        size="icon-xs"
        label={t(($) => $.strip.close, { name })}
        onClick={() => useTabStore.getState().closeTab(tab.id)}
      >
        <X />
      </IconButton>
    </div>
  );
}

/** Terminal, browser, files, changes: one menu, terminals listed by where they run. */
function NewTool({ slug, open, onOpenChange }: { slug: string } & Picking) {
  const { t } = useT("window");
  const { t: tWorkbench } = useT("workbench");
  const closed = useTabStore((state) => (state.closedTabs[slug]?.length ?? 0) > 0);
  const opens: Record<string, () => void> = {
    "tool:browser": () => openBrowser(),
    "tool:files": () => void useTabStore.getState().openTab(`/${slug}/files`, "", { activate: true }),
    "tool:changes": openDiffs,
    "tool:reopen": () => void useTabStore.getState().reopenClosedTab(),
  };
  return (
    <TerminalMenu
      label={t(($) => $.strip.add)}
      open={open}
      onOpenChange={onOpenChange}
      trigger={
        <IconButton label={t(($) => $.strip.add)} tooltipSide="bottom" className="size-7 shrink-0 text-muted-foreground">
          <Plus className="size-3.5" />
        </IconButton>
      }
      lead={{
        heading: t(($) => $.strip.open),
        items: [
          { value: "tool:browser", label: tWorkbench(($) => $.tab.browser), action: <Globe aria-hidden /> },
          { value: "tool:files", label: tWorkbench(($) => $.tab.files), action: <Folder aria-hidden /> },
          { value: "tool:changes", label: t(($) => $.strip.changes), action: <GitBranch aria-hidden /> },
          ...(closed ? [{ value: "tool:reopen", label: t(($) => $.strip.reopen), action: <RotateCcw aria-hidden /> }] : []),
        ],
      }}
      onPickLead={(value) => opens[value]?.()}
    />
  );
}

/** The widest page header on screen, and the room it has. */
function useHeaderSlot(): { slot: HTMLElement | null; width: number } {
  const slots = useToolSlots();
  const [, setTick] = useState(0);
  const headers = slots
    .filter((slot) => !slot.closest("aside, [data-beside-pane], [role=dialog]"))
    .map((slot) => ({ slot, header: slot.closest("header") }));
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setTick((tick) => tick + 1));
    for (const { header } of headers) if (header) observer.observe(header);
    return () => observer.disconnect();
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps
  let best: { slot: HTMLElement | null; width: number } = { slot: null, width: 0 };
  for (const { slot, header } of headers) {
    const width = header?.clientWidth ?? 0;
    if (width > best.width) best = { slot, width };
  }
  return best;
}

/** Whether the list of what can be opened is out. */
interface Picking {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function Strip({ slug, tools, frontId, room, ...picking }: { slug: string; tools: Tab[]; frontId: string; room: number } & Picking) {
  const { t } = useT("window");
  const besideId = useBesideTab()?.id ?? null;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  // Null: nothing that can go beside is being dragged.
  const [over, setOver] = useState<boolean | null>(null);
  const fit = Math.max(0, Math.floor((room - HEADER_ROOM) / CHIP_ROOM));
  // The one in front is always among those shown.
  const shown = useMemo(() => {
    if (tools.length <= fit) return tools;
    const first = tools.slice(0, fit);
    const front = tools.find((tab) => tab.id === frontId);
    return front && fit > 0 && !first.includes(front) ? [...first.slice(0, -1), front] : first;
  }, [tools, fit, frontId]);
  const hidden = tools.filter((tab) => !shown.includes(tab));
  const onEdge = useRef(false);

  const move = (id: string, target: string | null) => {
    const store = useTabStore.getState();
    const group = store.activeWorkspaceSlug ? store.byWorkspace[store.activeWorkspaceSlug] : undefined;
    const from = group?.tabs.findIndex((tab) => tab.id === id) ?? -1;
    const to = group?.tabs.findIndex((tab) => tab.id === target) ?? -1;
    if (from >= 0 && to >= 0) store.moveTab(from, to);
  };

  return (
    <div data-slot="window-tools" role="group" aria-label={t(($) => $.strip.label)} className="flex min-w-0 items-center gap-0.5" style={NO_DRAG}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragMove={({ active, activatorEvent, delta }) => {
          const tab = tools.find((candidate) => candidate.id === active.id);
          if (!tab || !canBeside(tab.url) || !(activatorEvent instanceof PointerEvent)) return;
          onEdge.current = activatorEvent.clientX + delta.x > window.innerWidth - EDGE && delta.y > 24;
          setOver(onEdge.current);
        }}
        onDragEnd={({ active, over: target }) => {
          setOver(null);
          if (onEdge.current) {
            onEdge.current = false;
            putBeside(String(active.id));
          } else if (target) move(String(active.id), String(target.id));
        }}
        onDragCancel={() => {
          onEdge.current = false;
          setOver(null);
        }}
      >
        <SortableContext items={shown.map((tab) => tab.id)} strategy={horizontalListSortingStrategy}>
          {shown.map((tab) => (
            <Chip key={tab.id} tab={tab} active={tab.id === frontId} beside={tab.id === besideId} />
          ))}
        </SortableContext>
      </DndContext>
      {hidden.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-caption text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid data-popup-open:bg-surface-selected">
            <Terminal aria-hidden className="size-3.5" />
            {shown.length === 0 ? t(($) => $.strip.tools, { count: hidden.length }) : `+${hidden.length}`}
            {hidden.some((tab) => tab.unseen) ? <span aria-hidden className="size-1.5 rounded-full bg-brand" /> : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            {hidden.map((tab) => (
              <Hidden key={tab.id} tab={tab} />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <NewTool slug={slug} {...picking} />
      {over !== null
        ? createPortal(
            <div
              aria-hidden
              data-slot="window-beside-drop"
              className={cn(
                "pointer-events-none fixed top-24 right-2 bottom-8 z-40 flex w-32 items-center justify-center rounded-page border-2 border-dashed p-2 text-center text-caption transition-colors duration-100 motion-reduce:transition-none",
                over ? "border-brand bg-brand/10 text-foreground" : "border-border bg-surface-raised/80 text-muted-foreground",
              )}
            >
              {t(($) => $.beside.drop)}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function ToolStrip() {
  const { t } = useT("window");
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const group = useActiveGroup();
  const { slot, width } = useHeaderSlot();
  const projects = useMemo(
    () => new Map((group?.tabs ?? []).filter((tab) => tab.projectId).map((tab) => [tab.projectId!, 1] as const)),
    [group?.tabs],
  );
  useForgetGoneProjects(projects);
  // Held here, so the shortcut also works where no strip shows yet.
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const show = () => setPicking(true);
    window.addEventListener(NEW_TOOL_EVENT, show);
    return () => window.removeEventListener(NEW_TOOL_EVENT, show);
  }, []);
  if (!slug || !group) return null;
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  const toolInFront = !!front && isToolUrl(front.url);
  const projectId = group.projectId ?? null;
  const tools = group.tabs.filter((tab) => isToolUrl(tab.url) && (tab.projectId ?? null) === projectId);
  const page = pageSessionOf(group);
  const back =
    toolInFront && page ? (
      <IconButton
        label={t(($) => $.strip.back)}
        tooltipSide="bottom"
        className="size-7 shrink-0 text-muted-foreground"
        style={NO_DRAG}
        onClick={() => useTabStore.getState().setActiveTab(page.id)}
      >
        <ArrowLeft className="size-3.5" />
      </IconButton>
    ) : null;

  if (slot) {
    return createPortal(
      <div className="flex min-w-0 items-center gap-1 pl-1">
        <span aria-hidden className="mr-1 h-4 w-px shrink-0 bg-border" />
        {back}
        <Strip slug={slug} tools={tools} frontId={group.activeTabId} room={width} open={picking} onOpenChange={setPicking} />
      </div>,
      slot,
    );
  }
  // No header to sit in. A page with nothing open keeps its whole height.
  if (!toolInFront && tools.length === 0 && !picking) return null;
  return (
    <div data-slot="window-tool-row" className="flex h-10 w-full shrink-0 items-center gap-1 border-b px-2">
      {back}
      <Strip slug={slug} tools={tools} frontId={group.activeTabId} room={window.innerWidth} open={picking} onOpenChange={setPicking} />
    </div>
  );
}
