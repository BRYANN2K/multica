import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { UI_EASE_OUT } from "@multica/ui/lib/motion";
import { toast } from "sonner";
import { X, Plus, ListX, ListEnd, AppWindow, ExternalLink, Link2, Globe, GitBranch, PanelRight, Terminal } from "@multica/ui/icons";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";
import type { ForkTerminalTarget } from "@shared/fork-workbench";
import { PinToggleIcon } from "@multica/ui/components/common/toggle-icons";
import { copyText } from "@multica/ui/lib/clipboard";
import { useNavigation } from "@multica/views/navigation";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import {
  restrictToHorizontalAxis,
  restrictToParentElement,
} from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@multica/ui/components/ui/context-menu";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { useScrollFade } from "@multica/ui/hooks/use-scroll-fade";
import { cn } from "@multica/ui/lib/utils";
import { useTabStore, useActiveGroup, type Tab } from "@/stores/tab-store";
import { openIssueTab, useIssueTabTitle } from "@/stores/issue-tabs";
import { useT } from "@multica/views/i18n";
import {
  useTabPresentation,
  ResourceLeadingVisual,
} from "@multica/views/layout";
import { parseEntityWindowPath } from "../../../shared/entity-window";

const TAB_SCROLL_FADE_SIZE = 24;
const TAB_ENTRY_EASE = [0.22, 1, 0.36, 1] as const;
const TAB_CLOSE_DURATION = 0.14;
const TAB_GAP_PX = 6;
const REDUCED_ADDED_HIGHLIGHT_MS = 180;
const REDUCED_ATTENTION_HOLD_MS = 250;
const REDUCED_EDGE_FEEDBACK_MS = 250;

type TabSnapshot = {
  workspaceSlug: string | null;
  ids: Set<string>;
};

function getAddedTabIds(
  previous: TabSnapshot | null,
  workspaceSlug: string | null,
  currentIds: string[],
) {
  if (
    !previous ||
    previous.workspaceSlug !== workspaceSlug ||
    currentIds.length <= previous.ids.size
  ) {
    return [];
  }

  return currentIds.filter((id) => !previous.ids.has(id));
}

function getTabElement(
  scroller: HTMLDivElement,
  tabId?: string,
): HTMLElement | null {
  if (!tabId) {
    return scroller.querySelector<HTMLElement>('[data-tab-active="true"]');
  }

  return Array.from(
    scroller.querySelectorAll<HTMLElement>("[data-tab-id]"),
  ).find((candidate) => candidate.dataset.tabId === tabId) ?? null;
}

function getTabScrollTarget(
  scroller: HTMLDivElement,
  tab: HTMLElement,
): number {
  const maxScrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  if (maxScrollLeft <= 1) return 0;

  const scrollerRect = scroller.getBoundingClientRect();
  const tabRect = tab.getBoundingClientRect();
  const hasHiddenLeft = scroller.scrollLeft > 1;
  const hasHiddenRight = scroller.scrollLeft < maxScrollLeft - 1;
  const visibleLeft =
    scrollerRect.left + (hasHiddenLeft ? TAB_SCROLL_FADE_SIZE : 0);
  const visibleRight =
    scrollerRect.right - (hasHiddenRight ? TAB_SCROLL_FADE_SIZE : 0);

  if (tabRect.left < visibleLeft) {
    return Math.max(0, scroller.scrollLeft - (visibleLeft - tabRect.left));
  }
  if (tabRect.right > visibleRight) {
    return Math.min(
      maxScrollLeft,
      scroller.scrollLeft + (tabRect.right - visibleRight),
    );
  }
  return scroller.scrollLeft;
}

// Keep scrolling scoped to the strip. Native scrollIntoView can also move
// scrollable desktop-shell ancestors and displace the whole window chrome.
function keepTabVisible(
  scroller: HTMLDivElement | null,
  tabId?: string,
  behavior: ScrollBehavior = "auto",
) {
  if (!scroller) return;
  const tab = getTabElement(scroller, tabId);
  if (!tab || tab.hasAttribute("inert")) return;

  const target = getTabScrollTarget(scroller, tab);
  if (Math.abs(target - scroller.scrollLeft) <= 1) return;

  if (behavior === "smooth" && typeof scroller.scrollTo === "function") {
    scroller.scrollTo({ left: target, behavior: "smooth" });
    return;
  }
  scroller.scrollLeft = target;
}

function SortableTabItem({
  tab,
  isActive,
  isOnly,
  canCloseOthers,
  canCloseRight,
  isNew,
  shouldReduceMotion,
  v1 = false,
}: {
  tab: Tab;
  isActive: boolean;
  /**
   * True iff this is the only tab in the workspace. Hiding X on the last
   * tab matches existing behavior and avoids the surprise of the store's
   * last-tab reseed kicking in. Pinned tabs always hide X (RFC §3 D3c).
   */
  isOnly: boolean;
  canCloseOthers: boolean;
  canCloseRight: boolean;
  isNew: boolean;
  shouldReduceMotion: boolean;
  v1?: boolean;
}) {
  const { t } = useT("settings");
  const setActiveTab = useTabStore((s) => s.setActiveTab);
  const addTab = useTabStore((s) => s.addTab);
  const closeTab = useTabStore((s) => s.closeTab);
  const closeOtherTabs = useTabStore((s) => s.closeOtherTabs);
  const closeTabsToRight = useTabStore((s) => s.closeTabsToRight);
  const { getShareableUrl } = useNavigation();
  const togglePin = useTabStore((s) => s.togglePin);
  const updateTab = useTabStore((s) => s.updateTab);
  const rememberIssueIdentity = useTabStore((s) => s.rememberIssueIdentity);
  const attentionSequence = useTabStore((s) =>
    s.tabAttention?.tabId === tab.id ? s.tabAttention.sequence : 0,
  );
  const clearTabAttention = useTabStore((s) => s.clearTabAttention);
  const entityWindowPath = parseEntityWindowPath(tab.url);

  // The tab's leading visual and title are derived live from its URL and the
  // query cache — a resource's own icon/status/avatar and its real title,
  // updated as the cache updates. `tab.title` is only a persisted first-frame
  // fallback. See @multica/views useTabPresentation.
  const { visual, title: resolvedTitle, titleResolved, issueIdentity } = useTabPresentation(tab.url, tab.title, { fetch: true });
  const draftTitle = useIssueTabTitle(tab.url);
  const title = draftTitle || resolvedTitle;
  const issueUuid = issueIdentity?.id;
  const issueIdentifier = issueIdentity?.identifier;
  useEffect(() => {
    if (issueUuid && issueIdentifier) {
      rememberIssueIdentity(tab.id, issueUuid, issueIdentifier);
    }
  }, [tab.id, issueUuid, issueIdentifier, rememberIssueIdentity]);
  const pinLabel = tab.pinned
    ? t(($) => $.desktop.tab_bar.unpin)
    : t(($) => $.desktop.tab_bar.pin);
  const closeLabel = t(($) => $.desktop.tab_bar.close);
  const closeOthersLabel = t(($) => $.desktop.tab_bar.close_others);
  const openTabLabel = t(($) => $.desktop.tab_bar.open_tab);
  const openWindowLabel = t(($) => $.desktop.tab_bar.open_window);
  const tabName = tab.pinned
    ? t(($) => $.desktop.tab_bar.pinned_name, { title })
    : title;

  // Persist each tab's resolved title so it survives as the next
  // session's first-frame fallback. The tab strip itself always renders the
  // live resolved `title`; `tab.title` is just the persisted seed. This
  // replaces the old document.title → MutationObserver → tab.title path (the OS
  // window title resolves from the same URL via DocumentTitleSync).
  useEffect(() => {
    if (!titleResolved || draftTitle !== null) return;
    if (tab.title !== title) updateTab(tab.id, { title });
  }, [draftTitle, titleResolved, title, tab.id, tab.title, updateTab]);

  const isPresent = useIsPresent();
  // The sortable node is the tab frame so its drag boundary is the entire strip.
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tab.id, disabled: !isPresent });

  // Pin is a secondary interaction state, not an identity: a pinned tab keeps
  // its resource visual (a project's icon, an issue's status, an actor's
  // avatar) rather than collapsing to a Pin glyph. Pinned-ness is conveyed by
  // position, the suppressed close button, and the hover Pin/Unpin action.
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    WebkitAppRegion: "no-drag",
    zIndex: isDragging ? 20 : undefined,
  } as React.CSSProperties;

  const handleClick = () => {
    if (isActive) return;
    setActiveTab(tab.id);
  };

  const handleClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    closeTab(tab.id);
  };

  const handleTogglePin = (e: React.MouseEvent) => {
    e.stopPropagation();
    togglePin(tab.id);
  };

  const stopDragOnAction = (e: React.PointerEvent) => {
    e.stopPropagation();
  };

  const handleCopyLink = () => {
    void copyText(getShareableUrl(tab.url)).then((ok) => {
      if (ok) toast.success(t(($) => $.desktop.tab_bar.link_copied));
    });
  };

  const handleOpenInNewTab = () => {
    if (entityWindowPath?.kind !== "doc") return;
    const tabId = addTab(tab.url, title);
    if (tabId) setActiveTab(tabId);
  };

  const handleOpenAsWindow = () => {
    if (!entityWindowPath) return;
    if (typeof window.desktopAPI.openEntityWindow === "function") {
      void window.desktopAPI.openEntityWindow({
        path: entityWindowPath.path,
        title,
      });
      return;
    }
    if (entityWindowPath.kind === "issue") {
      void window.desktopAPI.openIssueWindow({
        path: entityWindowPath.path,
        title,
      });
    }
  };

  // Pinned tabs keep their full title (RFC §3 D1v-ii FINAL). The only visual
  // differences vs. unpinned tabs are the suppressed X (closing requires
  // explicit Unpin) — the leading visual is the resource's own identity, same
  // as an unpinned tab. Pin/Unpin is reachable via the hover action button
  // below and the right-click menu.
  const showCloseButton = !tab.pinned && !isOnly;
  const actionSlotKey = showCloseButton ? "with-close" : "pin-only";
  const [isEntering, setIsEntering] = useState(isNew && !shouldReduceMotion);
  const [showAddedHighlight, setShowAddedHighlight] = useState(isNew);

  useEffect(() => {
    if (!isDragging) return;
    setIsEntering(false);
    setShowAddedHighlight(false);
  }, [isDragging]);

  useEffect(() => {
    if (!showAddedHighlight || !shouldReduceMotion) return;
    const timer = window.setTimeout(
      () => setShowAddedHighlight(false),
      REDUCED_ADDED_HIGHLIGHT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [showAddedHighlight, shouldReduceMotion]);

  useEffect(() => {
    if (attentionSequence <= 0 || !shouldReduceMotion) return;
    const timer = window.setTimeout(
      () => clearTabAttention(attentionSequence),
      REDUCED_ATTENTION_HOLD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [attentionSequence, shouldReduceMotion, clearTabAttention]);

  const tabButton = (
    <button
      type="button"
      {...attributes}
      {...listeners}
      onClick={handleClick}
      // Browser convention: middle click closes the tab. Pinned (and sole)
      // tabs suppress the close affordance, so middle click follows suit.
      onAuxClick={(e) => {
        if (e.button !== 1 || !showCloseButton) return;
        e.preventDefault();
        handleClose(e);
      }}
      aria-label={tabName}
      data-tab-active={isActive ? "true" : undefined}
      data-tab-entering={isEntering ? "true" : undefined}
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      className={cn(
        "group relative flex size-full min-w-0 items-center gap-1.5 px-2.5 text-caption transition-colors",
        "select-none cursor-default",
        isActive
          ? "font-medium text-foreground"
          : "text-muted-foreground hover:text-foreground",
        isDragging && "opacity-60",
      )}
    >
      <ResourceLeadingVisual visual={visual} />
      {/* Reserve right clearance before Pin/Close fade in, and hold it until
          they fade out, so the title's own mask never overlaps the icons on
          any transition frame or translucent/glass tab. Keying both the title
          slot and action cluster on actionSlotKey keeps them in lockstep when
          Close mounts or unmounts (sole tab -> 2 tabs while hovered, or
          moving quickly from a sole tab to click New Tab mid-fade-out). */}
      <span
        key={actionSlotKey}
        data-tab-title-slot
        className={cn(
          "min-w-0 flex-1 transition-[padding-right] duration-75 delay-75 ease-ui-out motion-reduce:transition-none",
          "group-hover:duration-75 group-hover:delay-0 group-active:duration-75 group-active:delay-0",
          showCloseButton
            ? "group-hover:pr-7 group-active:pr-7"
            : "group-hover:pr-3 group-active:pr-3",
        )}
      >
        <span
          className="block w-full overflow-hidden whitespace-nowrap text-left"
          style={{
            maskImage: "linear-gradient(to right, black calc(100% - 12px), transparent)",
            WebkitMaskImage: "linear-gradient(to right, black calc(100% - 12px), transparent)",
          }}
        >
          {title}
        </span>
      </span>
      {/* group-active keeps Pin/Close shown while pressed. In macOS fullscreen on a
          secondary display, Electron sends an offset pointermove right after
          pointerdown (electron/electron#55100); that drops :hover, hides the
          button before mouseup, and the click lands on the tab instead. */}
      <span
        key={`actions-${actionSlotKey}`}
        data-tab-actions
        className={cn(
          "pointer-events-none absolute inset-y-1.5 right-1.5 flex items-center gap-0.5",
          "opacity-0 transition-opacity duration-[60ms] delay-0 ease-ui-in motion-reduce:transition-none",
          "group-hover:opacity-100 group-hover:duration-100 group-hover:delay-75 group-hover:ease-ui-out",
          "group-active:opacity-100 group-active:duration-100 group-active:delay-75 group-active:ease-ui-out",
        )}
      >
        <span
          onClick={handleTogglePin}
          onPointerDown={stopDragOnAction}
          role="button"
          aria-label={pinLabel}
          title={pinLabel}
          className="pointer-events-none flex size-3.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-100 ease-ui-out motion-reduce:transition-none group-hover:pointer-events-auto group-active:pointer-events-auto hover:bg-muted-foreground/20 hover:text-foreground"
        >
          <PinToggleIcon pinned={Boolean(tab.pinned)} className="size-2.5" />
        </span>
        {showCloseButton && (
          <span
            onClick={handleClose}
            onPointerDown={stopDragOnAction}
            role="button"
            aria-label={closeLabel}
            className="pointer-events-none flex size-3.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-100 ease-ui-out motion-reduce:transition-none group-hover:pointer-events-auto group-active:pointer-events-auto hover:bg-muted-foreground/20 hover:text-foreground"
          >
            <X className="size-2.5" />
          </span>
        )}
      </span>
    </button>
  );

  return (
    <motion.div
      ref={setNodeRef}
      style={style}
      inert={!isPresent}
      initial={false}
      exit={
        shouldReduceMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : v1
            ? {
                width: 0,
                minWidth: 0,
                paddingRight: 0,
                opacity: 0,
                transition: { duration: TAB_CLOSE_DURATION, ease: UI_EASE_OUT },
              }
            : {
                width: 0,
                minWidth: 0,
                opacity: 0,
                marginRight: -TAB_GAP_PX,
                transition: { duration: TAB_CLOSE_DURATION, ease: UI_EASE_OUT },
              }
      }
      data-tab-frame
      data-tab-id={tab.id}
      data-mc="tab"
      data-active={isActive ? "true" : "false"}
      data-pinned={tab.pinned ? "true" : "false"}
      className={cn(
        "h-full",
        v1 ? "w-[230px] min-w-[134px] pr-1.5" : "w-56 min-w-32",
        isActive && "z-10",
        isEntering && "overflow-hidden",
        !isPresent && "pointer-events-none overflow-hidden",
      )}
    >
      <motion.div
        className="group/tab relative size-full"
        initial={isEntering ? { opacity: 0, x: 8 } : false}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: isEntering ? 0.18 : 0, ease: TAB_ENTRY_EASE }}
        onAnimationComplete={() => setIsEntering(false)}
      >
        {/* V1 lifts the active tab into a crisp canvas-matched surface pill flush
            with MainCanvas and gives inactive tabs a soft tinted surface so each
            tab reads clearly against the top bar; legacy shell keeps the borderless
            tonal pill. */}
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 inset-y-1.5 rounded-lg transition-[background-color,opacity] duration-150 ease-ui-out motion-reduce:transition-none",
            isActive
              ? v1
                ? "bg-page-canvas shadow-surface ring-hairline ring-page-border"
                : "bg-sidebar-accent"
              : v1
                ? "bg-page-canvas/55 group-hover/tab:bg-page-canvas/85"
                : "bg-transparent group-hover/tab:bg-sidebar-accent/55",
            isDragging && "opacity-60",
          )}
        />
        <ContextMenu>
          <TooltipHint label={tab.pinned ? tabName : undefined} side="bottom">
            <ContextMenuTrigger render={tabButton} />
          </TooltipHint>
          <ContextMenuContent>
            {entityWindowPath && (
              <>
                {entityWindowPath.kind === "doc" && (
                  <ContextMenuItem onClick={handleOpenInNewTab}>
                    <ExternalLink />
                    {openTabLabel}
                  </ContextMenuItem>
                )}
                <ContextMenuItem onClick={handleOpenAsWindow}>
                  <AppWindow />
                  {openWindowLabel}
                </ContextMenuItem>
                <ContextMenuSeparator />
              </>
            )}
            <ContextMenuItem onClick={() => togglePin(tab.id)}>
              <PinToggleIcon pinned={Boolean(tab.pinned)} />
              {pinLabel}
            </ContextMenuItem>
            {draftTitle === null && (
              <ContextMenuItem onClick={handleCopyLink}>
                <Link2 />
                {t(($) => $.desktop.tab_bar.copy_link)}
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem
              variant="destructive"
              disabled={tab.pinned || isOnly}
              onClick={() => closeTab(tab.id)}
            >
              <X />
              {closeLabel}
            </ContextMenuItem>
            <ContextMenuItem
              variant="destructive"
              disabled={!canCloseOthers}
              onClick={() => closeOtherTabs(tab.id)}
            >
              <ListX />
              {closeOthersLabel}
            </ContextMenuItem>
            <ContextMenuItem
              variant="destructive"
              disabled={!canCloseRight}
              onClick={() => closeTabsToRight(tab.id)}
            >
              <ListEnd />
              {t(($) => $.desktop.tab_bar.close_right)}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        {showAddedHighlight &&
          (shouldReduceMotion ? (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 inset-y-1.5 rounded-lg bg-primary/10 opacity-40 ring-1 ring-inset ring-primary/20"
            />
          ) : (
            <motion.span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 inset-y-1.5 rounded-lg bg-primary/10 ring-1 ring-inset ring-primary/20"
              initial={{ opacity: 0.65 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.42 }}
              onAnimationComplete={() => setShowAddedHighlight(false)}
            />
          ))}
        {attentionSequence > 0 &&
          // Keyed so each background open of this tab replays the flash.
          (shouldReduceMotion ? (
            <span
              key={attentionSequence}
              aria-hidden
              data-tab-attention
              className="pointer-events-none absolute inset-x-0 inset-y-1.5 rounded-lg bg-brand/20 opacity-60 ring-2 ring-inset ring-brand/70"
            />
          ) : (
            <motion.span
              key={attentionSequence}
              aria-hidden
              data-tab-attention
              className="pointer-events-none absolute inset-x-0 inset-y-1.5 rounded-lg bg-brand/20 ring-2 ring-inset ring-brand/70"
              initial={{ opacity: 0 }}
              animate={{ opacity: [0, 1, 0, 1, 0] }}
              transition={{ duration: 0.9, ease: "easeOut" }}
              onAnimationComplete={() => clearTabAttention(attentionSequence)}
            />
          ))}
      </motion.div>
    </motion.div>
  );
}

function NewTabEdgeFeedback({
  newTabId,
  scrollerRef,
  shouldReduceMotion,
}: {
  newTabId: string | null;
  scrollerRef: RefObject<HTMLDivElement | null>;
  shouldReduceMotion: boolean;
}) {
  const sequenceRef = useRef(0);
  const [signal, setSignal] = useState<{
    tabId: string;
    sequence: number;
  } | null>(null);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !newTabId) return;
    const tab = getTabElement(scroller, newTabId);
    if (!tab || getTabScrollTarget(scroller, tab) === scroller.scrollLeft) {
      return;
    }

    sequenceRef.current += 1;
    setSignal({ tabId: newTabId, sequence: sequenceRef.current });
  }, [newTabId, scrollerRef]);

  useEffect(() => {
    if (!signal || !shouldReduceMotion) return;
    const { sequence } = signal;
    const timer = window.setTimeout(() => {
      setSignal((current) => (current?.sequence === sequence ? null : current));
    }, REDUCED_EDGE_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [signal, shouldReduceMotion]);

  if (!signal) return null;

  if (shouldReduceMotion) {
    return (
      <div
        key={`${signal.tabId}-${signal.sequence}`}
        aria-hidden
        data-new-tab-edge-feedback="true"
        className="pointer-events-none absolute inset-y-1.5 right-0 z-20 w-8 rounded-r-lg bg-gradient-to-l from-primary/35 via-primary/10 to-transparent opacity-50"
      />
    );
  }

  return (
    <motion.div
      key={`${signal.tabId}-${signal.sequence}`}
      aria-hidden
      data-new-tab-edge-feedback="true"
      className="pointer-events-none absolute inset-y-1.5 right-0 z-20 w-8 rounded-r-lg bg-gradient-to-l from-primary/35 via-primary/10 to-transparent"
      initial={{ opacity: 0, x: 4 }}
      animate={{ opacity: [0, 0.8, 0], x: 0 }}
      transition={{
        opacity: {
          duration: 0.45,
          times: [0, 0.18, 1],
          ease: "easeOut",
        },
        x: {
          duration: 0.18,
          ease: TAB_ENTRY_EASE,
        },
      }}
      onAnimationComplete={() => {
        setSignal((current) =>
          current?.sequence === signal.sequence ? null : current,
        );
      }}
    />
  );
}

function ForkWorkbenchButtons() {
  const activeWorkspaceSlug = useTabStore((s) => s.activeWorkspaceSlug);
  const addTab = useTabStore((s) => s.addTab);
  const setActiveTab = useTabStore((s) => s.setActiveTab);
  const filesPanelOpen = useForkWorkbenchStore((s) => s.filesPanelOpen);
  const toggleFilesPanel = useForkWorkbenchStore((s) => s.toggleFilesPanel);
  const selectedProjectPath = useForkWorkbenchStore((s) => s.selectedProjectPath);

  const [termMenuOpen, setTermMenuOpen] = useState(false);
  const [termTargets, setTermTargets] = useState<ForkTerminalTarget[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [customLabel, setCustomLabel] = useState("");
  const [customCmd, setCustomCmd] = useState("");
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const api = window.desktopAPI?.forkWorkbench;
    if (!api) return;
    const unsubOpen = api.onOpenBrowserTab(({ tabId, url }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      if (!slug) return;
      const query = url ? `?url=${encodeURIComponent(url)}` : "";
      const id = store.addTab(`/${slug}/browser/${tabId}${query}`, "");
      if (id) store.setActiveTab(id);
    });
    const unsubClose = api.onCloseBrowserTab(({ tabId }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      const grp = slug ? store.byWorkspace[slug] : undefined;
      if (!grp) return;
      const match = grp.tabs.find((tab) => tab.url.includes(`/browser/${tabId}`));
      if (match) store.closeTab(match.id);
    });
    const unsubOpenTerm = api.onOpenTerminalTab(({ termId, targetId, title, cwd }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      if (!slug) return;
      const qs = new URLSearchParams({
        target: targetId,
        ...(title ? { title } : {}),
        ...(cwd ? { cwd } : {}),
      }).toString();
      const id = store.addTab(`/${slug}/terminal/${termId}?${qs}`, "");
      if (id) store.setActiveTab(id);
    });
    const unsubCloseTerm = api.onCloseTerminalTab(({ termId }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      const grp = slug ? store.byWorkspace[slug] : undefined;
      if (!grp) return;
      const match = grp.tabs.find((tab) => tab.url.includes(`/terminal/${termId}`));
      if (match) store.closeTab(match.id);
    });
    return () => {
      unsubOpen();
      unsubClose();
      unsubOpenTerm();
      unsubCloseTerm();
    };
  }, []);

  useEffect(() => {
    if (!termMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setTermMenuOpen(false);
        setShowAddForm(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [termMenuOpen]);

  if (!activeWorkspaceSlug) return null;

  const openPath = (path: string) => {
    const id = addTab(path, "");
    if (id) setActiveTab(id);
  };

  const openBrowser = () => {
    const browserId = `b-${Date.now().toString(36)}`;
    openPath(`/${activeWorkspaceSlug}/browser/${browserId}`);
  };

  const handleToggleTermMenu = async () => {
    const next = !termMenuOpen;
    setTermMenuOpen(next);
    setShowAddForm(false);
    if (next && window.desktopAPI?.forkWorkbench) {
      setLoadingTargets(true);
      try {
        const list = await window.desktopAPI.forkWorkbench.listTerminalTargets();
        setTermTargets(list);
      } finally {
        setLoadingTargets(false);
      }
    }
  };

  const openTerminalForTarget = (target: ForkTerminalTarget) => {
    const termId = `t-${Date.now().toString(36)}`;
    const qs = new URLSearchParams({
      target: target.id,
      title: target.label,
      ...(target.kind === "local" && selectedProjectPath ? { cwd: selectedProjectPath } : {}),
    }).toString();
    openPath(`/${activeWorkspaceSlug}/terminal/${termId}?${qs}`);
    setTermMenuOpen(false);
  };

  const handleAddCustomTarget = async () => {
    const label = customLabel.trim();
    const cmdLine = customCmd.trim();
    if (!label || !cmdLine) return;
    const parts = cmdLine.split(/\s+/);
    const command = parts[0]!;
    const args = parts.slice(1);
    const res = await window.desktopAPI.forkWorkbench.addTerminalTarget({
      label,
      kind: "custom",
      detail: cmdLine,
      command,
      args,
    });
    if (res.ok) {
      setCustomLabel("");
      setCustomCmd("");
      setShowAddForm(false);
      const list = await window.desktopAPI.forkWorkbench.listTerminalTargets();
      setTermTargets(list);
    }
  };

  return (
    <div
      className="relative ml-0.5 flex shrink-0 items-center gap-0.5 border-l border-border/60 pl-1"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
    >
      {/* Dynamic Terminal target picker */}
      <div ref={menuRef} className="relative">
        <TooltipHint label="Open Terminal (Mac / K8s / SSH)" side="bottom">
          <button
            type="button"
            onClick={() => void handleToggleTermMenu()}
            aria-label="Open Terminal menu"
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
              termMenuOpen
                ? "bg-muted text-foreground"
                : "text-faint-foreground hover:bg-muted/50 hover:text-foreground",
            )}
          >
            <Terminal className="size-3.5" />
          </button>
        </TooltipHint>

        {termMenuOpen && (
          <div className="fixed top-10 z-50 w-72 rounded-lg border border-border bg-popover p-1.5 text-xs shadow-xl">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-muted-foreground">
              <span>Open Terminal on…</span>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="text-primary hover:underline"
              >
                {showAddForm ? "Cancel" : "+ Custom"}
              </button>
            </div>

            {showAddForm && (
              <div className="mb-1.5 space-y-1.5 rounded-md border border-border bg-background p-2">
                <input
                  type="text"
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="Label (e.g. Staging Pod)"
                  className="h-7 w-full rounded border border-border bg-card px-2 text-xs outline-none"
                />
                <input
                  type="text"
                  value={customCmd}
                  onChange={(e) => setCustomCmd(e.target.value)}
                  placeholder="Command (e.g. ssh my-host)"
                  className="h-7 w-full rounded border border-border bg-card px-2 font-mono text-[11px] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAddCustomTarget()}
                  className="h-7 w-full rounded bg-primary text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  Save target
                </button>
              </div>
            )}

            <div className="max-h-72 overflow-y-auto">
              {loadingTargets ? (
                <p className="px-2 py-2 text-muted-foreground">Discovering Mac / K8s / SSH…</p>
              ) : termTargets.length === 0 ? (
                <p className="px-2 py-2 text-muted-foreground">No targets discovered.</p>
              ) : (
                termTargets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => openTerminalForTarget(t)}
                    className="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-muted"
                  >
                    <span className="truncate font-medium text-foreground">{t.label}</span>
                    <span className="truncate font-mono text-[10px] text-muted-foreground">
                      {t.detail}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <TooltipHint label="Browser (agent + annotate)" side="bottom">
        <button
          type="button"
          onClick={openBrowser}
          aria-label="Open Browser tab"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-faint-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <Globe className="size-3.5" />
        </button>
      </TooltipHint>

      <TooltipHint label="Git Diffs (worktrees & branches)" side="bottom">
        <button
          type="button"
          onClick={() => openPath(`/${activeWorkspaceSlug}/diffs`)}
          aria-label="Open Git Diffs tab"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-faint-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <GitBranch className="size-3.5" />
        </button>
      </TooltipHint>

      <TooltipHint label={filesPanelOpen ? "Hide Project Files panel" : "Show Project Files panel"} side="bottom">
        <button
          type="button"
          onClick={toggleFilesPanel}
          aria-label="Toggle Project Files panel"
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
            filesPanelOpen
              ? "bg-muted text-foreground"
              : "text-faint-foreground hover:bg-muted/50 hover:text-foreground",
          )}
        >
          <PanelRight className="size-3.5" />
        </button>
      </TooltipHint>
    </div>
  );
}

function NewTabButton() {
  const { t } = useT("settings");
  const newTabLabel = t(($) => $.desktop.tab_bar.new);

  return (
    <TooltipHint label={newTabLabel} side="bottom">
      <button
        type="button"
        onClick={openIssueTab}
        aria-label={newTabLabel}
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        className="flex size-7 shrink-0 items-center justify-center self-center rounded-md text-faint-foreground transition-colors hover:bg-muted/50 hover:text-muted-foreground"
      >
        <Plus className="size-3.5" />
      </button>
    </TooltipHint>
  );
}

export function TabBar({ v1 = false }: { v1?: boolean } = {}) {
  const group = useActiveGroup();
  const moveTab = useTabStore((s) => s.moveTab);
  const activeWorkspaceSlug = useTabStore((s) => s.activeWorkspaceSlug);
  const shouldReduceMotion = useReducedMotion();
  const tabScrollRef = useRef<HTMLDivElement>(null);
  const previousTabsRef = useRef<TabSnapshot | null>(null);
  const tabFadeStyle = useScrollFade(
    tabScrollRef,
    TAB_SCROLL_FADE_SIZE,
    "horizontal",
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      // `tolerance` cancels a press whose first move already lands far away,
      // so it stays a click. In macOS native full screen on a secondary
      // display, Electron sends exactly such a move right after a press near
      // the top of the window (electron/electron#55100); started as a drag,
      // it would swallow the tab click.
      activationConstraint: { distance: 5, tolerance: 100 },
    }),
  );

  const tabs = group?.tabs ?? [];
  const activeTabId = group?.activeTabId ?? "";
  const tabIds = tabs.map((t) => t.id);
  const tabOrder = tabIds.join("\0");
  const tabLayoutKey = tabs
    .map((tab) => `${tab.id}:${tab.pinned ? "pinned" : "unpinned"}`)
    .join("\0");
  const addedTabIds = getAddedTabIds(
    previousTabsRef.current,
    activeWorkspaceSlug,
    tabIds,
  );
  const addedTabIdSet = new Set(addedTabIds);
  const newestTabId = addedTabIds.at(-1) ?? null;
  const backgroundAddedTabId =
    newestTabId && newestTabId !== activeTabId ? newestTabId : null;
  const pinnedCount = tabs.filter((t) => t.pinned).length;
  const unpinnedCount = tabs.length - pinnedCount;

  useLayoutEffect(() => {
    const currentTabIds = tabOrder ? tabOrder.split("\0") : [];
    const newlyAddedIds = getAddedTabIds(
      previousTabsRef.current,
      activeWorkspaceSlug,
      currentTabIds,
    );
    previousTabsRef.current = {
      workspaceSlug: activeWorkspaceSlug,
      ids: new Set(currentTabIds),
    };

    if (newlyAddedIds.length > 0) {
      if (newlyAddedIds.includes(activeTabId)) {
        keepTabVisible(
          tabScrollRef.current,
          activeTabId,
          shouldReduceMotion ? "auto" : "smooth",
        );
      }
      // Background additions intentionally preserve the user's current tab and
      // scroll position. NewTabEdgeFeedback handles the offscreen acknowledgement.
      return;
    }

    keepTabVisible(tabScrollRef.current);
  }, [
    activeWorkspaceSlug,
    activeTabId,
    shouldReduceMotion,
    tabLayoutKey,
    tabOrder,
  ]);

  const tabAttention = useTabStore((s) => s.tabAttention);
  useEffect(() => {
    if (!tabAttention) return;
    keepTabVisible(
      tabScrollRef.current,
      tabAttention.tabId,
      shouldReduceMotion ? "auto" : "smooth",
    );
  }, [tabAttention, shouldReduceMotion]);

  useEffect(() => {
    const scroller = tabScrollRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;

    // Sidebar and window resizing can hide the active tab without changing
    // activeTabId, so keep it visible as the strip's viewport changes.
    const resizeObserver = new ResizeObserver(() => keepTabVisible(scroller));
    resizeObserver.observe(scroller);
    return () => resizeObserver.disconnect();
  }, []);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = tabs.findIndex((t) => t.id === active.id);
    const to = tabs.findIndex((t) => t.id === over.id);
    // The store clamps the destination to within the source tab's zone
    // (pinned vs unpinned), so this call is safe even when the user tries
    // to drag across the boundary — the tab will land at the boundary.
    if (from !== -1 && to !== -1) moveTab(from, to);
  };

  return (
    <div
      className={cn(
        "flex h-full min-w-0 max-w-full items-center justify-start",
        v1 ? "w-fit gap-0 pl-0 pr-2" : "w-full gap-1.5 px-2",
      )}
    >
      <div className="relative flex h-full min-w-0 flex-1 items-center">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToHorizontalAxis, restrictToParentElement]}
          onDragEnd={handleDragEnd}
        >
          {/* px-px keeps the active pill's ring inside the scroller's clip. */}
          <div
            ref={tabScrollRef}
            data-tab-scroll-container
            className={cn(
              "no-scrollbar flex h-full min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden overscroll-x-contain px-px",
              v1 ? "gap-0" : "gap-1.5",
            )}
            style={tabFadeStyle}
          >
            <SortableContext items={tabIds} strategy={horizontalListSortingStrategy}>
              <AnimatePresence key={activeWorkspaceSlug ?? "none"}>
                {tabs.flatMap((tab, index) => {
                  const nodes = [
                    <SortableTabItem
                      key={tab.id}
                      tab={tab}
                      isActive={tab.id === activeTabId}
                      isOnly={tabs.length === 1}
                      canCloseOthers={tabs.some(
                        (candidate) => candidate.id !== tab.id && !candidate.pinned,
                      )}
                      canCloseRight={tabs.some(
                        (candidate, i) => i > index && !candidate.pinned,
                      )}
                      isNew={addedTabIdSet.has(tab.id)}
                      shouldReduceMotion={shouldReduceMotion}
                      v1={v1}
                    />,
                  ];
                  if (tab.pinned && index === pinnedCount - 1 && unpinnedCount > 0) {
                    nodes.push(
                      <div
                        key="__pinned-divider__"
                        aria-hidden
                        className={cn(
                          "h-4 w-px shrink-0 bg-surface-border",
                          v1 && "mr-1.5",
                        )}
                      />,
                    );
                  }
                  return nodes;
                })}
              </AnimatePresence>
            </SortableContext>
          </div>
        </DndContext>
        <NewTabEdgeFeedback
          newTabId={backgroundAddedTabId}
          scrollerRef={tabScrollRef}
          shouldReduceMotion={shouldReduceMotion}
        />
      </div>
      {group && (
        <>
          <NewTabButton />
          <ForkWorkbenchButtons />
        </>
      )}
    </div>
  );
}
