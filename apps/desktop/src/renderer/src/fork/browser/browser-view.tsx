// One browser tab: the address bar, the page itself, and the tools around it.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useCurrentWorkspace } from "@multica/core/paths";
import { projectResourcesOptions } from "@multica/core/projects";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  LocateFixed,
  MessageSquare,
  Monitor,
  MessagesSquare,
  MoreHorizontal,
  RotateCw,
  ScrollText,
  Search,
  Smartphone,
  Tablet,
  WifiOff,
  X,
} from "@multica/ui/icons";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import { clampGrabPayload } from "@shared/element-grab/clamp-grab-payload";
import { GRAB_GUEST_SCRIPT } from "@shared/element-grab/grab-script";
import type { GrabPayload } from "@shared/element-grab/grab-types";
import { parseGrabReport } from "@shared/element-grab/parse-grab-report";
import type { ForkBrowserSize } from "@shared/fork-workbench";
import type { PageNotes } from "@multica/views/window/studio-task";
import { SegmentedToggle } from "@multica/views/common/segmented-toggle";
import { AgentChat } from "@multica/views/chat/agent-chat";
import { useT } from "@multica/views/i18n";
import { NoteEditor } from "@/components/page-preview/note-editor";
import { useTabStore } from "@/stores/tab-store";
import { AgentPicker, DriverControls, HandOver, useAgents } from "../shared/agent-control";
import { FindBar } from "../shared/find-bar";
import { Message } from "../shared/message";
import { browserUrl } from "../shared/open-tab";
import { BesideButton, ownsKeys } from "../window/beside-button";
import { annotationsToMarkdown } from "./annotations";
import { useAgentPages, usePageUse } from "./agent-pages";
import { BrowserLogs } from "./browser-logs";
import { BrowserNotes } from "./browser-notes";
import { usePageNotes } from "./page-notes";
import { parseAddress, shortAddress } from "./browser-url";
import { PageStage } from "./page-stage";
import { SidePane } from "./side-pane";
import { listen, type Webview } from "./webview";

const PARTITION = "persist:multica-preview";
/** Chromium's code for a load that was replaced by another one. */
const ABORTED = -3;
/** Said in the words of the page once shown. */
const CRASHED = "crashed";

const SIZES = [
  { screen: "fill", size: null },
  { screen: "phone", size: [390, 844] },
  { screen: "tablet", size: [820, 1180] },
  { screen: "laptop", size: [1280, 800] },
] as const satisfies { screen: string; size: ForkBrowserSize }[];
const sizeKey = (size: ForkBrowserSize) => size?.join("x") ?? "fill";
const sizeName = (size: ForkBrowserSize) => size?.join(" × ") ?? "";

/** The widths one click away where the page is the whole view. */
const WIDTHS = [
  { screen: "desktop", icon: Monitor, size: SIZES[0].size },
  { screen: "tablet", icon: Tablet, size: SIZES[2].size },
  { screen: "phone", icon: Smartphone, size: SIZES[1].size },
] as const;

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface PageState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
}

export function pageHandOver(task: string, tabId: string, url: string): string {
  return [
    task,
    "",
    "---",
    `Do this in the page I have open: \`${tabId}\`, at ${url}.`,
    `Use the \`multica-browser\` command with \`--page ${tabId}\`: \`snapshot\`, then act, then look at a \`screenshot\`. Do not open another page: I am watching this one.`,
    "If I take the page, stop and use `wait --control` until I hand it back.",
  ].join("\n");
}

export function BrowserView({
  tabId,
  initialUrl,
  projectId,
  active,
  beside = false,
  alone = false,
  split,
  placed = false,
  onAddress,
  overlay,
}: {
  tabId: string;
  initialUrl: string;
  /** The project this tool was opened in. */
  projectId?: string | null;
  /** In the center. */
  active: boolean;
  /** Shown beside the center. */
  beside?: boolean;
  /** Beside a center that is not a page: keys from inside the page are for it. */
  alone?: boolean;
  /** Where it sits when the area is shared with the other one. */
  split?: CSSProperties;
  /** Drawn inside a page, as its view. */
  placed?: boolean;
  /** Told each address of a page that is not a tab in front. */
  onAddress?: (url: string) => void;
  /** Stands over the foot of the page, out of the way while a note is written. */
  overlay?: (notes: PageNotes) => ReactNode;
}) {
  const shown = active || beside || placed;
  const { t } = useT("workbench");
  const { t: tWindow } = useT("window");
  const api = window.desktopAPI.forkWorkbench;
  const [src, setSrc] = useState(() => parseAddress(initialUrl));
  const [webview, setWebview] = useState<Webview | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<PageState>({
    url: src ?? "",
    title: "",
    loading: Boolean(src),
    canGoBack: false,
    canGoForward: false,
    error: null,
  });
  const [address, setAddress] = useState<string | null>(null);
  const { driver, pointer, size, zoom, chat } = usePageUse(tabId);
  const updateUse = useAgentPages((state) => state.update);
  const setZoom = (next: number) => updateUse(tabId, { zoom: next });
  const agents = useAgents();
  const [handingTo, setHandingTo] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [side, setSide] = useState<"notes" | "logs" | "chat" | null>(null);
  const [annotating, setAnnotating] = useState(false);
  const [annotations, setAnnotations] = usePageNotes(tabId);
  const [picked, setPicked] = useState<{ payload: GrabPayload; screenshot?: string } | null>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active || placed);
  activeRef.current = active || placed;

  const go = (raw: string) => {
    const url = parseAddress(raw);
    if (!url) {
      toast.error(t(($) => $.browser.not_address), { description: t(($) => $.browser.address_example) });
      return;
    }
    setAddress(null);
    setPage((state) => ({ ...state, url, error: null, loading: true }));
    // A load that fails is reported by the page's own event.
    if (webview && ready) void webview.loadURL(url).catch(() => {});
    else setSrc(url);
    webview?.focus();
  };

  /** Tell the app and the agents where this page is. */
  const report = useCallback(() => {
    if (!webview) return;
    const url = webview.getURL();
    const title = webview.getTitle();
    if (!url || url === "about:blank") return;
    setPage((state) => ({
      ...state,
      url,
      title,
      canGoBack: webview.canGoBack(),
      canGoForward: webview.canGoForward(),
    }));
    void api.registerBrowserTab({
      tabId,
      webContentsId: webview.getWebContentsId(),
      url,
      title,
      active: activeRef.current,
    });
  }, [api, tabId, webview]);

  useEffect(() => {
    if (!webview) return;
    const stopAnnotating = () => {
      setAnnotating(false);
      setPicked(null);
    };
    return listen(webview, {
      "dom-ready": () => {
        setReady(true);
        report();
      },
      "did-start-loading": () => setPage((state) => ({ ...state, loading: true })),
      "did-stop-loading": () => setPage((state) => ({ ...state, loading: false })),
      "did-navigate": () => {
        stopAnnotating();
        setPage((state) => ({ ...state, error: null }));
        report();
      },
      "did-navigate-in-page": report,
      "page-title-updated": report,
      "did-start-navigation": ({ url, isMainFrame }) => {
        if (!isMainFrame || !url || /^(https?:|about:blank|chrome-error:)/.test(url)) return;
        webview.stop();
        void window.desktopAPI.openExternal(url);
      },
      "did-fail-load": ({ errorCode, errorDescription, validatedURL, isMainFrame }) => {
        if (!isMainFrame || errorCode === ABORTED) return;
        setPage((state) => ({ ...state, url: validatedURL, error: errorDescription, loading: false }));
      },
      "render-process-gone": () => setPage((state) => ({ ...state, error: CRASHED, loading: false })),
      "console-message": async ({ message }) => {
        const grab = parseGrabReport(message ?? "");
        if (grab?.type === "exited") return stopAnnotating();
        if (grab?.type !== "selected") return;
        const payload = clampGrabPayload(grab.payload);
        if (!payload) return;
        const shot = await window.desktopAPI
          .capturePreviewElement({
            webContentsId: webview.getWebContentsId(),
            rect: payload.target.rectViewport,
            devicePixelRatio: payload.page.devicePixelRatio || 1,
          })
          .catch(() => null);
        setPicked({ payload, screenshot: shot?.ok ? shot.dataUrl : undefined });
      },
    });
  }, [webview, report]);

  // Coming back to a page that failed tries again: its server may be up now.
  const retry = useRef(() => {});
  retry.current = () => page.error && page.url && go(page.url);
  useEffect(() => void (shown && retry.current()), [shown]);

  // Coming to the front makes this the page agents drive by default.
  useEffect(() => {
    if ((active || placed) && ready) report();
    if (!shown) webview?.blur();
  }, [active, placed, shown, ready, webview, report]);

  // The tab carries the name of the agent until a person takes it or it is done.
  const agentName = driver && !driver.held ? driver.name : "";
  // Keep the tab's address and title, so it is restored where it was.
  useEffect(() => {
    if (!active || !page.url) return;
    const { activeWorkspaceSlug, navigateActiveSession } = useTabStore.getState();
    if (!activeWorkspaceSlug) return;
    navigateActiveSession(browserUrl(activeWorkspaceSlug, tabId, page.url, agentName), { replace: true });
  }, [active, page.url, tabId, agentName]);

  const keepAddress = useRef(onAddress);
  keepAddress.current = onAddress;
  useEffect(() => {
    if (placed && page.url) keepAddress.current?.(page.url);
  }, [placed, page.url]);

  useEffect(
    () => () => {
      void api.unregisterBrowserTab(tabId);
      useAgentPages.getState().remove(tabId);
    },
    [api, tabId],
  );
  useEffect(() => {
    if (webview && ready) webview.setZoomFactor(zoom);
  }, [webview, ready, zoom, page.url]);

  useEffect(() => {
    if (!webview || !ready) return;
    const script = annotating
      ? `${GRAB_GUEST_SCRIPT};window.__multicaGrab && window.__multicaGrab.arm()`
      : "window.__multicaGrab && window.__multicaGrab.disarm()";
    void webview.executeJavaScript(script).catch(() => {});
  }, [webview, ready, annotating]);

  useEffect(() => {
    if (!shown) return;
    if (!src) addressField.current?.focus();
    const listener = (event: KeyboardEvent) => {
      if (!event.metaKey || event.shiftKey || event.altKey || !ownsKeys(event, beside)) return;
      const key = event.key.toLowerCase();
      if (key !== "l" && key !== "f") return;
      event.preventDefault();
      event.stopPropagation();
      if (key === "l") addressField.current?.focus();
      else setFinding(true);
    };
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [shown, beside, src]);

  // The same keys while the page has the keyboard, and reloading from anywhere.
  useEffect(() => {
    if (!active && !placed && !(beside && alone)) return;
    return api.onBrowserKey(({ key }) => {
      if (key === "address") addressField.current?.focus();
      else if (key === "find") setFinding(true);
      else if (key === "reload") webview?.reload();
      else webview?.reloadIgnoringCache();
    });
  }, [active, placed, beside, alone, api, webview]);

  const saveNote = (note: string) => {
    if (!picked) return;
    const { target, page: at } = picked.payload;
    setAnnotations((items) => [
      ...items,
      {
        id: `note-${Date.now().toString(36)}`,
        note,
        tag: target.tagName,
        selector: target.selector,
        text: target.textSnippet,
        componentName: target.reactComponents ?? undefined,
        sourceFile: target.sourceFile ?? undefined,
        url: at.sanitizedUrl || page.url,
        screenshotDataUrl: picked.screenshot,
        createdAt: Date.now(),
      },
    ]);
    setPicked(null);
    setAnnotating(false);
    setSide("notes");
  };

  const sizes: { label: string; size: ForkBrowserSize }[] = SIZES.map(({ screen, size: preset }) => ({
    label: t(($) => $.browser.size[screen], { size: sizeName(preset) }),
    size: preset,
  }));
  // One an agent chose is listed too.
  if (!sizes.some((preset) => sizeKey(preset.size) === sizeKey(size))) sizes.push({ label: sizeName(size), size });
  const handedTo = agents.find((agent) => agent.id === handingTo);
  const chatAgent = agents.find((agent) => agent.id === chat?.agentId) ?? null;

  return (
    <div
      ref={root}
      inert={!shown}
      aria-hidden={!shown}
      data-fork-browser={tabId}
      data-beside-pane={beside || undefined}
      style={split}
      // Out of sight rather than hidden, and never quite transparent while an
      // agent uses it: Chrome stops drawing what nobody could see.
      className={cn(
        "absolute inset-0 flex flex-col bg-page-canvas",
        split && "overflow-hidden",
        split && !placed && "rounded-page border border-page-border",
        !shown && "pointer-events-none",
        !shown && (driver ? "opacity-[0.001]" : "opacity-0"),
      )}
    >
      <div className="relative flex h-11 shrink-0 items-center gap-1 border-b px-2">
        <IconButton size="icon-xs" label={t(($) => $.browser.back)} disabled={!page.canGoBack} onClick={() => webview?.goBack()}>
          <ArrowLeft />
        </IconButton>
        <IconButton size="icon-xs" label={t(($) => $.browser.forward)} disabled={!page.canGoForward} onClick={() => webview?.goForward()}>
          <ArrowRight />
        </IconButton>
        <IconButton
          size="icon-xs"
          label={page.loading ? t(($) => $.terminal.stop) : t(($) => $.common.reload)}
          disabled={!src}
          onClick={() => (page.loading ? webview?.stop() : webview?.reload())}
        >
          {page.loading ? <X /> : <RotateCw />}
        </IconButton>
        <form
          className="mx-1 min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            go(address ?? page.url);
          }}
        >
          <input
            ref={addressField}
            value={address ?? shortAddress(page.url)}
            onFocus={(event) => {
              setAddress(page.url);
              const field = event.currentTarget;
              requestAnimationFrame(() => field.select());
            }}
            onBlur={() => setAddress(null)}
            onChange={(event) => setAddress(event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key === "Escape") event.currentTarget.blur();
            }}
            aria-label={t(($) => $.browser.address)}
            placeholder={t(($) => $.browser.address_placeholder)}
            spellCheck={false}
            className="h-7 w-full rounded-md bg-muted px-2.5 text-label outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
          />
        </form>
        {placed ? (
          <div role="group" aria-label={tWindow(($) => $.tool.width)} className="shrink-0">
          <SegmentedToggle
            value={sizeKey(size)}
            onChange={(next) => updateUse(tabId, { size: WIDTHS.find((width) => sizeKey(width.size) === next)?.size ?? null })}
            equalWidth={false}
            buttonClassName="px-1.5"
            options={WIDTHS.map(({ screen, icon: Icon, size: preset }) => [
              sizeKey(preset),
              <Icon key={screen} aria-label={tWindow(($) => $.tool[screen])} className="size-3.5" />,
            ] as const)}
          />
          </div>
        ) : null}
        <DriverControls driver={driver} onHold={(held) => api.holdBrowserTab(tabId, held)} />
        {chat ? (
          <IconButton
            size="icon-xs"
            label={chatAgent ? t(($) => $.agent.chat_with, { agent: chatAgent.name }) : t(($) => $.agent.chat)}
            aria-pressed={side === "chat"}
            onClick={() => setSide(side === "chat" ? null : "chat")}
          >
            <MessagesSquare />
          </IconButton>
        ) : null}
        {ready && !driver ? <AgentPicker agents={agents} onPick={setHandingTo} /> : null}
        <Button
          variant={annotating ? "brand" : "ghost"}
          size="xs"
          disabled={!ready}
          aria-pressed={annotating}
          onClick={() => {
            setAnnotating(!annotating);
            setPicked(null);
          }}
        >
          <LocateFixed />
          {annotating ? t(($) => $.browser.pick) : t(($) => $.browser.annotate)}
        </Button>
        <IconButton
          size={annotations.length ? "xs" : "icon-xs"}
          label={t(($) => $.browser.notes)}
          aria-pressed={side === "notes"}
          onClick={() => setSide(side === "notes" ? null : "notes")}
        >
          <MessageSquare />
          {annotations.length || null}
        </IconButton>
        <IconButton
          size="icon-xs"
          label={t(($) => $.browser.logs)}
          aria-pressed={side === "logs"}
          disabled={!ready}
          onClick={() => setSide(side === "logs" ? null : "logs")}
        >
          <ScrollText />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger render={<IconButton size="icon-xs" label={t(($) => $.browser.more)} disabled={!src} />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem onClick={() => setFinding(true)}>
              <Search />
              {t(($) => $.browser.find_in)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void window.desktopAPI.openExternal(page.url)}>
              <ExternalLink />
              {t(($) => $.browser.open_default)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => webview?.reloadIgnoringCache()}>{t(($) => $.browser.reload_no_cache)}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => webview?.openDevTools()}>{t(($) => $.browser.devtools)}</DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                void copyText(tabId).then((ok) => (ok ? toast.success(t(($) => $.browser.id_copied)) : toast.error(t(($) => $.common.copy_failed))))
              }
            >
              {t(($) => $.browser.copy_id)}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t(($) => $.browser.size_title)}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={sizeKey(size)}
                onValueChange={(next) => updateUse(tabId, { size: sizes.find((item) => sizeKey(item.size) === next)?.size ?? null })}
              >
                {sizes.map(({ label, size: item }) => (
                  <DropdownMenuRadioItem key={sizeKey(item)} value={sizeKey(item)}>
                    {label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <div className="flex items-center gap-1 px-2 py-1 text-label">
              <span className="mr-auto">{t(($) => $.browser.zoom)}</span>
              <Button
                variant="ghost"
                size="xs"
                disabled={zoom === ZOOMS[0]}
                onClick={() => setZoom(ZOOMS[ZOOMS.indexOf(zoom) - 1]!)}
                aria-label={t(($) => $.browser.zoom_out)}
              >
                −
              </Button>
              <Button variant="ghost" size="xs" className="w-12 tabular-nums" onClick={() => setZoom(1)}>
                {Math.round(zoom * 100)}%
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={zoom === ZOOMS.at(-1)}
                onClick={() => setZoom(ZOOMS[ZOOMS.indexOf(zoom) + 1]!)}
                aria-label={t(($) => $.browser.zoom_in)}
              >
                +
              </Button>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
        <BesideButton />
        {page.loading ? (
          <div
            aria-hidden
            className="absolute inset-x-0 -bottom-px h-0.5 animate-pulse bg-brand motion-reduce:animate-none"
          />
        ) : null}
      </div>

      {finding && webview ? (
        <PageFind
          webview={webview}
          onClose={() => {
            webview.stopFindInPage("clearSelection");
            setFinding(false);
          }}
        />
      ) : null}

      {handedTo ? (
        <HandOver
          key={handedTo.id}
          agent={handedTo}
          message={(task) => pageHandOver(task, tabId, page.url)}
          onStarted={(started) => {
            updateUse(tabId, { chat: started });
            setSide("chat");
          }}
          onClose={() => setHandingTo(null)}
        />
      ) : null}

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 overflow-hidden">
          {src ? (
            <PageStage size={size} driver={driver} pointer={pointer}>
              <webview
                ref={setWebview as never}
                src={src}
                partition={PARTITION}
                // Without it links that open a new tab do nothing. The main
                // process decides where each one goes (`fork-links.ts`).
                // React only writes it on the element as text.
                {...({ allowpopups: "true" } as object)}
                style={{ display: "flex", width: "100%", height: "100%" }}
              />
            </PageStage>
          ) : (
            <StartPage projectId={projectId} onOpen={go} />
          )}
          {page.error ? (
            <div className="absolute inset-0 bg-page-canvas">
              <Message
                icon={WifiOff}
                title={t(($) => $.browser.did_not_load, { page: shortAddress(page.url) || t(($) => $.browser.this_page) })}
                action={
                  <Button variant="outline" size="xs" onClick={() => go(page.url)}>
                    <RotateCw />
                    {t(($) => $.common.try_again)}
                  </Button>
                }
              >
                {page.error === CRASHED ? t(($) => $.browser.crashed) : page.error}
              </Message>
            </div>
          ) : null}
          {overlay && !picked ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center *:pointer-events-auto">
              {overlay({
                count: annotations.length,
                markdown: () => annotationsToMarkdown(annotations),
                clear: () => setAnnotations(() => []),
              })}
            </div>
          ) : null}
          {picked ? (
            <div className="absolute inset-x-4 bottom-4 z-10 flex justify-center">
              <div className="flex max-w-full items-end gap-3 rounded-lg border bg-surface-raised p-2 shadow-floating">
                {picked.screenshot ? (
                  <img src={picked.screenshot} alt="" className="max-h-24 max-w-40 rounded-md object-contain ring-1 ring-border" />
                ) : null}
                <NoteEditor
                  initialNote=""
                  onSave={saveNote}
                  onCancel={() => {
                    setPicked(null);
                    setAnnotating(false);
                  }}
                />
              </div>
            </div>
          ) : null}
        </div>
        {side === "notes" ? (
          <BrowserNotes
            annotations={annotations}
            onRemove={(id) => setAnnotations((items) => items.filter((item) => item.id !== id))}
            onClear={() => setAnnotations(() => [])}
            onClose={() => setSide(null)}
          />
        ) : null}
        {side === "chat" && chat ? (
          <SidePane title={chatAgent?.name ?? t(($) => $.agent.name)} onClose={() => setSide(null)}>
            <AgentChat key={chat.sessionId} agent={chatAgent} sessionId={chat.sessionId} />
          </SidePane>
        ) : null}
        {side === "logs" && webview && ready ? (
          <BrowserLogs webContentsId={webview.getWebContentsId()} active={active} onClose={() => setSide(null)} />
        ) : null}
      </div>
    </div>
  );
}

function PageFind({ webview, onClose }: { webview: Webview; onClose: () => void }) {
  const { t } = useT("workbench");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ at: number; count: number } | null>(null);
  useEffect(
    () =>
      listen(webview, {
        "found-in-page": ({ result }) => setFound({ at: result.activeMatchOrdinal, count: result.matches }),
      }),
    [webview],
  );
  return (
    <FindBar
      label={t(($) => $.browser.find_in)}
      query={query}
      found={found}
      onQuery={(next) => {
        setQuery(next);
        setFound(null);
        // `findNext: true` starts a new search in Electron.
        if (next) webview.findInPage(next, { findNext: true });
        else webview.stopFindInPage("clearSelection");
      }}
      onStep={(direction) => {
        if (query) webview.findInPage(query, { forward: direction === 1, findNext: false });
      }}
      onClose={onClose}
    />
  );
}

/** An empty tab offers what is running on this Mac right now, its project's servers first. */
function StartPage({ projectId, onOpen }: { projectId?: string | null; onOpen: (url: string) => void }) {
  const { t } = useT("workbench");
  const { t: tWindow } = useT("window");
  const wsId = useCurrentWorkspace()?.id;
  const resources = useQuery({
    ...projectResourcesOptions(wsId ?? "", projectId ?? ""),
    enabled: Boolean(wsId && projectId),
  });
  const servers = useQuery({
    queryKey: ["fork", "local-servers"],
    queryFn: () => window.desktopAPI.forkWorkbench.listLocalServers(),
    staleTime: 0,
    refetchInterval: 5000,
  });
  if (!servers.data?.length) {
    return (
      <Message icon={Globe} title={t(($) => $.browser.open_page)}>
        {servers.isPending ? t(($) => $.browser.looking) : t(($) => $.browser.no_server)}
      </Message>
    );
  }
  const folders = (resources.data ?? []).flatMap((resource) => {
    const path = (resource.resource_ref as { local_path?: unknown } | undefined)?.local_path;
    return resource.resource_type === "local_directory" && typeof path === "string" && path ? [path] : [];
  });
  const inProject = (cwd?: string) => Boolean(cwd && folders.some((folder) => cwd === folder || cwd.startsWith(`${folder}/`)));
  const here = servers.data.filter((server) => inProject(server.cwd));
  const elsewhere = servers.data.filter((server) => !inProject(server.cwd));
  const rows = (list: typeof servers.data) => (
    <ul>
      {list.map((server) => (
        <li key={server.url}>
          <button
            type="button"
            onClick={() => onOpen(server.url)}
            className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-label outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Globe className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{server.name}</span>
            <span className="ml-auto shrink-0 font-mono text-caption text-muted-foreground">
              {shortAddress(server.url)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="mx-auto w-full max-w-lg px-6 pt-16">
      <h2 className="mb-2 px-2 text-caption text-muted-foreground">{t(($) => $.browser.running_here)}</h2>
      {here.length > 0 && rows(here)}
      {here.length > 0 && elsewhere.length > 0 && (
        <h3 className="mt-3 mb-2 px-2 text-caption text-muted-foreground">{tWindow(($) => $.side.elsewhere)}</h3>
      )}
      {elsewhere.length > 0 && rows(elsewhere)}
    </div>
  );
}
