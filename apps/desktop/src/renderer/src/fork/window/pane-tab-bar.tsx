// Orca-style symmetric tab strip for both the left pane and the right pane.
// Any tab (browser, terminal, diffs, file, task, chat, factory, inbox) can be
// switched, closed, dragged across panes, swapped, or merged all to the left.

import { useState, type DragEvent } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Columns2,
  FileText,
  GitBranch,
  Globe,
  Inbox,
  MessageSquare,
  Plus,
  Terminal,
  X,
} from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { cn } from "@multica/ui/lib/utils";
import { useWindowStore } from "@multica/core/window";
import { useT } from "@multica/views/i18n";
import { isHomeUrl } from "@/stores/home-url";
import { splitTabUrl, useActiveGroup, useTabStore, type Tab } from "@/stores/tab-store";
import { isToolUrl } from "@/stores/window-tabs";
import { isTaskTool } from "../studio/store";
import { openBrowser, openDiffs, openTerminal } from "../shared/open-tab";
import {
  closeBeside,
  mergeAllLeft,
  moveToLeft,
  putBeside,
  swapPanes,
  useBesideTab,
  useBesideTabs,
  useLeftTabs,
  useOnHome,
  useScope,
} from "./frame";
import { canBeside } from "./model";
import { useFrameStore } from "./store";

const DRAG_MIME = "application/x-multica-tab-id";

function TabGlyph({ url }: { url: string }) {
  const { pathname } = splitTabUrl(url);
  const page = pathname.split("/")[2] ?? "";
  switch (page) {
    case "browser":
      return <Globe aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    case "terminal":
      return <Terminal aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    case "diffs":
      return <GitBranch aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    case "file":
    case "files":
      return <FileText aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    case "chat":
      return <MessageSquare aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    case "inbox":
    case "review":
      return <Inbox aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    default:
      return <FileText aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
  }
}

function tabLabel(tab: Tab): string {
  if (tab.title) return tab.title;
  const { pathname } = splitTabUrl(tab.url);
  const [, , page = "", id = ""] = pathname.split("/");
  if (page === "browser") return "Browser";
  if (page === "terminal") return "Terminal";
  if (page === "diffs") return "Diffs";
  if (page === "inbox" || page === "review") return "Inbox";
  if (page === "factory") return "Factory";
  if (page === "chat") return "Chat";
  if (id) return decodeURIComponent(id);
  return page || "Tab";
}

function openToolInPane(kind: "browser" | "terminal" | "diffs", pane: "left" | "right"): void {
  const before = useTabStore.getState();
  const slug = before.activeWorkspaceSlug;
  const prevActive = slug ? before.byWorkspace[slug]?.activeTabId : null;
  if (kind === "browser") openBrowser();
  else if (kind === "terminal") openTerminal({ targetId: "local" });
  else openDiffs();
  if (pane !== "right" || !slug) return;
  const after = useTabStore.getState();
  const newActive = after.byWorkspace[slug]?.activeTabId;
  if (newActive && newActive !== prevActive) {
    if (prevActive) useTabStore.getState().setActiveTab(prevActive);
    putBeside(newActive);
  }
}

export function PaneTabBar({ pane }: { pane: "left" | "right" }) {
  const { t } = useT("window");
  const { t: tWb } = useT("workbench");
  const scope = useScope();
  const onHome = useOnHome();
  const group = useActiveGroup();
  const leftTabs = useLeftTabs();
  const rightTabs = useBesideTabs();
  const activeRight = useBesideTab();
  const [dragOver, setDragOver] = useState(false);

  const studio = useWindowStore((state) => state.frame === "studio");
  const activeId = pane === "left" ? (group?.activeTabId ?? null) : (activeRight?.id ?? null);
  const tabs =
    pane === "right" ? rightTabs : studio ? leftTabs.filter((tab) => tab.id === activeId || !isTaskTool(tab.url)) : leftTabs;
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? null;

  // Keep the 3D Home sanctuary full-bleed when nothing is split beside it.
  if (pane === "left" && onHome && rightTabs.length === 0) return null;
  if (pane === "right" && tabs.length === 0) return null;
  // The Studio frame names the page in its dock: a strip of one page says nothing more.
  if (studio && pane === "left" && rightTabs.length === 0 && tabs.length <= 1 && !isToolUrl(activeTab?.url ?? "")) return null;
  if (pane === "left" && tabs.length <= 1 && rightTabs.length === 0 && activeTab && isHomeUrl(activeTab.url)) {
    return null;
  }

  const onDragStart = (event: DragEvent, tabId: string) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(DRAG_MIME, tabId);
    event.dataTransfer.setData("text/plain", tabId);
  };

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(DRAG_MIME) && !event.dataTransfer.types.includes("text/plain")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (!dragOver) setDragOver(true);
  };

  const onDrop = (event: DragEvent, beforeTabId?: string | null) => {
    event.preventDefault();
    setDragOver(false);
    const tabId = event.dataTransfer.getData(DRAG_MIME) || event.dataTransfer.getData("text/plain");
    if (!tabId) return;
    if (pane === "right") {
      putBeside(tabId, beforeTabId ?? null);
    } else {
      moveToLeft(tabId);
    }
  };

  const selectTab = (tab: Tab) => {
    if (pane === "right") {
      useFrameStore.getState().setBeside(scope, tab.id);
    } else {
      useTabStore.getState().setActiveTab(tab.id);
    }
  };

  const closeOne = (tab: Tab) => {
    if (pane === "right") {
      useFrameStore.getState().removeBesideTab(scope, tab.id);
    }
    useTabStore.getState().closeTab(tab.id);
  };

  const canMoveActive = Boolean(activeTab && (pane === "right" || canBeside(activeTab.url)));

  return (
    <div
      data-slot={pane === "left" ? "pane-left-tabs" : "pane-right-tabs"}
      onDragOver={onDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => onDrop(event, null)}
      className={cn(
        "flex h-9 shrink-0 items-center gap-1 border-b border-border bg-surface/40 px-1.5 transition-colors duration-100",
        dragOver && "bg-surface-selected ring-1 ring-inset ring-ring",
      )}
    >
      <div role="tablist" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          const title = tabLabel(tab);
          return (
            <div
              key={tab.id}
              draggable
              onDragStart={(event) => onDragStart(event, tab.id)}
              onDragOver={onDragOver}
              onDrop={(event) => {
                event.stopPropagation();
                onDrop(event, tab.id);
              }}
              className={cn(
                "group flex h-7 max-w-44 shrink-0 cursor-grab items-center gap-1 rounded-sm border border-transparent px-2 text-caption transition-colors",
                active
                  ? "border-border bg-surface-raised text-foreground font-medium"
                  : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                title={title}
                onClick={() => selectTab(tab)}
                className="flex min-w-0 items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
              >
                <TabGlyph url={tab.url} />
                <span className="truncate">{title}</span>
              </button>
              <button
                type="button"
                aria-label={`${t(($) => $.beside.back)} ${title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  closeOne(tab);
                }}
                className="ml-0.5 flex size-4 shrink-0 items-center justify-center rounded-xs text-muted-foreground opacity-0 transition-opacity hover:bg-surface-hover hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
              >
                <X aria-hidden className="size-3" />
              </button>
            </div>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <IconButton size="icon-xs" label={t(($) => $.beside.new_tab)} className="text-muted-foreground">
                <Plus aria-hidden className="size-3.5" />
              </IconButton>
            }
          />
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => openToolInPane("browser", pane)}>
              <Globe aria-hidden className="size-3.5" />
              {tWb(($) => $.tab.browser)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openToolInPane("terminal", pane)}>
              <Terminal aria-hidden className="size-3.5" />
              {tWb(($) => $.tab.terminal)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openToolInPane("diffs", pane)}>
              <GitBranch aria-hidden className="size-3.5" />
              {tWb(($) => $.tab.diffs)}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {canMoveActive && activeTab ? (
          <IconButton
            size="icon-xs"
            label={pane === "right" ? t(($) => $.beside.move_left) : t(($) => $.beside.move_right)}
            className="text-muted-foreground"
            onClick={() => (pane === "right" ? moveToLeft(activeTab.id) : putBeside(activeTab.id))}
          >
            <ArrowLeftRight aria-hidden className="size-3.5" />
          </IconButton>
        ) : null}

        {pane === "right" ? (
          <>
            <IconButton
              size="icon-xs"
              label={t(($) => $.beside.merge_left)}
              className="text-muted-foreground"
              onClick={mergeAllLeft}
            >
              <ArrowLeft aria-hidden className="size-3.5" />
            </IconButton>
            <IconButton
              size="icon-xs"
              label={t(($) => $.beside.swap)}
              className="text-muted-foreground"
              onClick={swapPanes}
            >
              <Columns2 aria-hidden className="size-3.5" />
            </IconButton>
            <IconButton
              size="icon-xs"
              label={t(($) => $.beside.back)}
              className="text-muted-foreground"
              onClick={closeBeside}
            >
              <X aria-hidden className="size-3.5" />
            </IconButton>
          </>
        ) : null}
      </div>
    </div>
  );
}
