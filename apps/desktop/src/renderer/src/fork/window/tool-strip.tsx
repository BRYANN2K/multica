// The open tools of the project on screen: terminals, web pages, files and
// changes. Pages are never tabs, so this is all there is to open and close.
// It sits in the header of the page; without one, on a row above the middle.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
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

/** The least a tool with a long name takes: 13 characters of it, its mark and its cross. */
const CHIP_ROOM = 144;
/** A name longer than this gives way no further than this many characters. */
const NAME_FLOOR = 13;
/** Kept beside the tools for the button that adds one, and for the list of the others. */
const ADD_ROOM = 40;
const MORE_ROOM = 44;
/** A title gives way to the tools down to this much. */
const TITLE_FLOOR = "6rem";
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
              "group/tool flex h-7 max-w-48 items-center rounded-md text-caption",
              name.length > NAME_FLOOR ? "min-w-0" : "shrink-0",
              active ? "bg-surface-selected text-foreground" : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
              isDragging && "opacity-60",
            )}
            style={{
              transform: CSS.Translate.toString(transform),
              transition,
              zIndex: isDragging ? 20 : undefined,
              minWidth: name.length > NAME_FLOOR ? `calc(${NAME_FLOOR}ch + 3.75rem)` : undefined,
            }}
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

/** What a header has left once its own title and actions have what they need. */
function roomIn(header: HTMLElement, slot: HTMLElement): number {
  const changed: [HTMLElement, string][] = [];
  const set = (element: HTMLElement, css: string) => {
    changed.push([element, element.style.cssText]);
    element.style.cssText += css;
  };
  // Measured as narrow as the header can be drawn, then put back before a frame.
  set(slot, "display:none;");
  for (const title of header.querySelectorAll<HTMLElement>(".truncate")) set(title, `max-width:${TITLE_FLOOR};`);
  const children = [...header.children].filter((child): child is HTMLElement => child instanceof HTMLElement);
  // At their widest, so that no label of an action counts as if it could wrap.
  // A container query box has no width of its own until it stops being one.
  for (const child of children) set(child, "flex:none;width:max-content;container-type:normal;");
  const style = getComputedStyle(header);
  const gaps = (parseFloat(style.columnGap) || 0) * children.length;
  const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  // What spills out counts too: a header may lay its actions over an empty box.
  const own = children.reduce((sum, child) => sum + Math.max(child.offsetWidth, child.scrollWidth), 0);
  for (const [element, css] of changed.reverse()) element.style.cssText = css;
  return header.clientWidth - own - gaps - padding;
}

/** The widest page header on screen, and the room it has for tools. */
function useHeaderSlot(): { slot: HTMLElement | null; room: number } {
  const slots = useToolSlots();
  const [best, setBest] = useState<{ slot: HTMLElement | null; room: number }>({ slot: null, room: 0 });
  useLayoutEffect(() => {
    const headers = slots
      .filter((slot) => !slot.closest("aside, [data-beside-pane], [role=dialog]"))
      .flatMap((slot) => {
        const header = slot.closest("header");
        return header ? [{ slot, header }] : [];
      });
    const measure = () => {
      const widest = headers.toSorted((a, b) => b.header.clientWidth - a.header.clientWidth)[0];
      const next = widest ? { slot: widest.slot, room: roomIn(widest.header, widest.slot) } : { slot: null, room: 0 };
      setBest((old) => (old.slot === next.slot && old.room === next.room ? old : next));
    };
    measure();
    const resized = new ResizeObserver(measure);
    // A title or an action that arrives later takes its room from the tools.
    const changed = new MutationObserver((records) => {
      if (records.some((record) => !headers.some(({ slot }) => slot.contains(record.target)))) measure();
    });
    for (const { header } of headers) {
      resized.observe(header);
      changed.observe(header, { childList: true, characterData: true, subtree: true });
    }
    return () => {
      resized.disconnect();
      changed.disconnect();
    };
  }, [slots]);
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
  const open = room - ADD_ROOM;
  const fit = Math.max(0, Math.floor((tools.length * CHIP_ROOM <= open ? open : open - MORE_ROOM) / CHIP_ROOM));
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
  const { slot, room } = useHeaderSlot();
  const [rowWidth, setRowWidth] = useState(0);
  const rowRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(() => setRowWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const projects = useMemo(
    () => new Map((group?.tabs ?? []).filter((tab) => tab.projectId).map((tab) => [tab.projectId!, 1] as const)),
    [group?.tabs],
  );
  useForgetGoneProjects(projects);
  const closed = useTabStore((state) => (slug ? (state.closedTabs[slug]?.length ?? 0) > 0 : false));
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

  // Less the rule before the tools, and the way back when it shows.
  const inHeader = room - (back ? 48 : 16);
  // A header that cannot show two of them leaves them to a row of their own.
  const two = Math.min(tools.length, 2) * CHIP_ROOM + ADD_ROOM + (tools.length > 2 ? MORE_ROOM : 0);
  // With no tool to show or bring back, the top bar's own buttons open one: a
  // second "+" beside the page's own would only be mistaken for it.
  if (!toolInFront && tools.length === 0 && !picking && !closed) return null;
  if (slot && inHeader >= two) {
    return createPortal(
      <div className="flex min-w-0 items-center gap-1 pl-1">
        <span aria-hidden className="mr-1 h-4 w-px shrink-0 bg-border" />
        {back}
        <Strip slug={slug} tools={tools} frontId={group.activeTabId} room={inHeader} open={picking} onOpenChange={setPicking} />
      </div>,
      slot,
    );
  }
  // No header to sit in, or no room in it. A page with nothing open keeps its whole height.
  if (!toolInFront && tools.length === 0 && !picking) return null;
  return (
    <div
      ref={rowRef}
      data-slot="window-tool-row"
      className="flex h-10 w-full shrink-0 items-center gap-1 border-b px-2"
    >
      {back}
      <Strip slug={slug} tools={tools} frontId={group.activeTabId} room={rowWidth - (back ? 48 : 16)} open={picking} onOpenChange={setPicking} />
    </div>
  );
}
