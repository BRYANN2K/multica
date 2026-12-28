// Fork-only standalone full-page Browser tab for Multica Desktop (Orca-style).
// Supports:
// - Full-page hardened <webview> (persist:multica-preview, no Node, sandboxed)
// - Back / Forward / Reload / URL bar / Open External
// - 1-click pills for live local Burner (sbx) 127.0.0.1 previews
// - Interactive DOM Annotate mode (reusing #13429 GRAB_GUEST_SCRIPT + capturePreviewElement + NoteEditor)
//   with live sync to fork-browser-bridge so agents read `multica-browser tab annotations`,
//   plus Copy Markdown for pasting into any issue/agent comment
// - Live Console & Network log drawer captured by Electron main process
// - Live registration with fork-browser-bridge so agents can run snapshot/click/fill/screenshot/eval!

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  Copy,
  ExternalLink,
  Globe,
  LocateFixed,
  RefreshCw,
  RotateCw,
  Trash2,
  X,
} from "@multica/ui/icons";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import { clampGrabPayload } from "@shared/element-grab/clamp-grab-payload";
import { GRAB_GUEST_SCRIPT } from "@shared/element-grab/grab-script";
import { parseGrabReport } from "@shared/element-grab/parse-grab-report";
import type { GrabPayload } from "@shared/element-grab/grab-types";
import type {
  ForkBrowserConsoleEntry,
  ForkBrowserNetworkEntry,
  ForkBrowserTabAnnotation,
  ForkBurnerPreview,
} from "@shared/fork-workbench";
import { NoteEditor } from "@/components/page-preview/note-editor";
import { normalizePreviewUrl } from "@/components/page-preview/page-preview";

const PREVIEW_PARTITION = "persist:multica-preview";

interface PreviewWebview extends HTMLElement {
  src: string;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  stop: () => void;
  getURL: () => string;
  getTitle: () => string;
  getWebContentsId: () => number;
  executeJavaScript: (code: string) => Promise<unknown>;
}

function formatAnnotationsMarkdown(items: ForkBrowserTabAnnotation[]): string {
  return items
    .map((item, idx) => {
      const loc = item.componentName
        ? ` (${item.componentName}${item.sourceFile ? ` @ ${item.sourceFile}${item.sourceLine ? `:${item.sourceLine}` : ""}` : ""})`
        : "";
      return [
        `### Note ${idx + 1}: \`<${item.tag}>\`${loc}`,
        `- **Note:** ${item.note}`,
        `- **URL:** ${item.url}`,
        `- **Selector:** \`${item.selector}\``,
        item.text ? `- **Text:** ${item.text.slice(0, 140)}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}

export function ForkBrowserPage() {
  const { browserId } = useParams<{ browserId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabKey = browserId || "default";
  const initialUrlParam = searchParams.get("url") || "";

  const webviewRef = useRef<PreviewWebview | null>(null);
  const guestReadyRef = useRef(false);
  const [guestReady, setGuestReady] = useState(false);
  const [address, setAddress] = useState(initialUrlParam);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(() =>
    initialUrlParam ? normalizePreviewUrl(initialUrlParam) : null,
  );
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const [annotate, setAnnotate] = useState(false);
  const [annotations, setAnnotations] = useState<ForkBrowserTabAnnotation[]>([]);
  const [showNotesPanel, setShowNotesPanel] = useState(false);
  const [editor, setEditor] = useState<{
    payload: GrabPayload;
    screenshotDataUrl?: string;
    x: number;
    y: number;
  } | null>(null);
  const [burnerPreviews, setBurnerPreviews] = useState<ForkBurnerPreview[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [logsTab, setLogsTab] = useState<"console" | "network">("console");
  const [consoleLogs, setConsoleLogs] = useState<ForkBrowserConsoleEntry[]>([]);
  const [networkLogs, setNetworkLogs] = useState<ForkBrowserNetworkEntry[]>([]);

  const loadBurnerPreviews = useCallback(async () => {
    try {
      const list = await window.desktopAPI.forkWorkbench.listBurnerPreviews();
      setBurnerPreviews(list);
    } catch {
      // optional
    }
  }, []);

  useEffect(() => {
    void loadBurnerPreviews();
  }, [loadBurnerPreviews]);

  // Sync annotations to Electron main bridge so `multica-browser tab annotations` reads them live
  useEffect(() => {
    void window.desktopAPI.forkWorkbench.syncBrowserAnnotations(tabKey, annotations);
  }, [tabKey, annotations]);

  // Unregister tab on unmount
  useEffect(() => {
    return () => {
      void window.desktopAPI.forkWorkbench.unregisterBrowserTab(tabKey);
    };
  }, [tabKey]);

  const registerGuest = useCallback(() => {
    const wv = webviewRef.current;
    if (!wv || !guestReadyRef.current || !wv.isConnected) return;
    try {
      const wcId = wv.getWebContentsId();
      const url = wv.getURL();
      const title = wv.getTitle();
      if (url && url !== "about:blank") {
        setAddress(url);
      }
      setCanBack(wv.canGoBack());
      setCanForward(wv.canGoForward());
      void window.desktopAPI.forkWorkbench.registerBrowserTab({
        tabId: tabKey,
        webContentsId: wcId,
        url,
        title,
        active: true,
      });
    } catch {
      // webview not attached yet
    }
  }, [tabKey]);

  const navigate = useCallback(
    (raw: string) => {
      const url = normalizePreviewUrl(raw);
      if (!url) {
        toast.error("Invalid URL (http:// or https:// required)");
        return;
      }
      setAddress(url);
      setAnnotate(false);
      setEditor(null);
      if (url !== loadedUrl) {
        guestReadyRef.current = false;
        setGuestReady(false);
        setLoadedUrl(url);
        setSearchParams({ url }, { replace: true });
      } else {
        webviewRef.current?.reload();
      }
    },
    [loadedUrl, setSearchParams],
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    navigate(address);
  };

  // Wire webview lifecycle + grab reports
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !loadedUrl) return;

    const onDomReady = () => {
      guestReadyRef.current = true;
      setGuestReady(true);
      registerGuest();
    };
    const onNavigate = () => {
      registerGuest();
    };
    const onStartNav = (event: Event & { url?: string; isMainFrame?: boolean }) => {
      if (!event.isMainFrame || !event.url) return;
      if (!event.url.startsWith("http://") && !event.url.startsWith("https://") && event.url !== "about:blank") {
        wv.stop();
        void window.desktopAPI.openExternal(event.url);
      }
    };
    const onConsole = async (event: Event & { message?: string }) => {
      const report = parseGrabReport(event.message ?? "");
      if (!report) return;
      if (report.type === "exited") {
        setAnnotate(false);
        setEditor(null);
        return;
      }
      if (report.type !== "selected") return;
      const payload = clampGrabPayload(report.payload);
      if (!payload) return;
      let screenshotDataUrl: string | undefined;
      try {
        const cap = await window.desktopAPI.capturePreviewElement({
          webContentsId: wv.getWebContentsId(),
          rect: payload.target.rectViewport,
          devicePixelRatio: payload.page.devicePixelRatio || 1,
        });
        if (cap.ok) screenshotDataUrl = cap.dataUrl;
      } catch {
        // best-effort capture
      }
      setEditor({
        payload,
        screenshotDataUrl,
        x: Math.max(16, Math.min(payload.target.rectViewport.x, 420)),
        y: Math.max(
          16,
          Math.min(payload.target.rectViewport.y + payload.target.rectViewport.height + 8, 360),
        ),
      });
    };

    wv.addEventListener("dom-ready", onDomReady);
    wv.addEventListener("did-navigate", onNavigate);
    wv.addEventListener("did-navigate-in-page", onNavigate);
    wv.addEventListener("page-title-updated", onNavigate);
    wv.addEventListener("did-start-navigation", onStartNav);
    wv.addEventListener("console-message", onConsole);
    return () => {
      wv.removeEventListener("dom-ready", onDomReady);
      wv.removeEventListener("did-navigate", onNavigate);
      wv.removeEventListener("did-navigate-in-page", onNavigate);
      wv.removeEventListener("page-title-updated", onNavigate);
      wv.removeEventListener("did-start-navigation", onStartNav);
      wv.removeEventListener("console-message", onConsole);
    };
  }, [loadedUrl, registerGuest]);

  // Inject/toggle GRAB_GUEST_SCRIPT when Annotate mode toggles
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !guestReady) return;
    if (annotate) {
      void wv
        .executeJavaScript(GRAB_GUEST_SCRIPT)
        .then(() => wv.executeJavaScript(`window.__multicaGrab && window.__multicaGrab.arm()`))
        .catch(() => {});
    } else {
      void wv
        .executeJavaScript(`window.__multicaGrab && window.__multicaGrab.disarm()`)
        .catch(() => {});
    }
  }, [annotate, guestReady]);

  // Poll console/network logs when drawer is open
  useEffect(() => {
    if (!showLogs || !guestReady) return;
    const fetchLogs = async () => {
      const wv = webviewRef.current;
      if (!wv) return;
      try {
        const res = await window.desktopAPI.forkWorkbench.getBrowserLogs(wv.getWebContentsId());
        setConsoleLogs(res.console);
        setNetworkLogs(res.network);
      } catch {
        // ignore
      }
    };
    void fetchLogs();
    const timer = window.setInterval(() => void fetchLogs(), 1500);
    return () => window.clearInterval(timer);
  }, [showLogs, guestReady]);

  const handleSaveNote = (note: string) => {
    if (!editor) return;
    const { target, page } = editor.payload;
    const next: ForkBrowserTabAnnotation = {
      id: `note-${Date.now().toString(36)}`,
      note,
      tag: target.tagName,
      selector: target.selector,
      text: target.textSnippet,
      componentName: target.reactComponents ?? undefined,
      sourceFile: target.sourceFile ?? undefined,
      url: page.sanitizedUrl || loadedUrl || address,
      screenshotDataUrl: editor.screenshotDataUrl,
      createdAt: Date.now(),
    };
    setAnnotations((prev) => [...prev, next]);
    setEditor(null);
    setAnnotate(false);
    setShowNotesPanel(true);
    toast.success("Annotation saved (visible to agents via multica-browser tab annotations)");
  };

  const handleCopyAllNotes = () => {
    if (annotations.length === 0) return;
    const md = formatAnnotationsMarkdown(annotations);
    void copyText(md).then((ok) => {
      if (ok) toast.success("Copied annotations as Markdown");
      else toast.error("Failed to copy annotations");
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Top browser navigation bar */}
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border px-2.5">
        <button
          type="button"
          disabled={!canBack}
          onClick={() => webviewRef.current?.goBack()}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-35"
          title="Back"
        >
          <ArrowLeft className="size-3.5" />
        </button>
        <button
          type="button"
          disabled={!canForward}
          onClick={() => webviewRef.current?.goForward()}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-35"
          title="Forward"
        >
          <ArrowRight className="size-3.5" />
        </button>
        <button
          type="button"
          disabled={!loadedUrl}
          onClick={() => webviewRef.current?.reload()}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-35"
          title="Reload"
        >
          <RotateCw className="size-3.5" />
        </button>

        <form onSubmit={onSubmit} className="flex min-w-0 flex-1 items-center">
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="http://127.0.0.1:18112 or https://..."
            className="h-7 w-full rounded-md border border-border bg-muted/40 px-2.5 font-mono text-xs text-foreground outline-none focus:border-primary/50 focus:bg-background"
          />
        </form>

        <button
          type="button"
          disabled={!guestReady}
          onClick={() => setAnnotate((v) => !v)}
          className={cn(
            "flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors disabled:opacity-40",
            annotate
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background text-foreground hover:bg-muted",
          )}
          title="Click any DOM element to capture a note + screenshot for agents"
        >
          <LocateFixed className="size-3.5" />
          Annotate
          {annotations.length > 0 && (
            <span className="rounded bg-foreground/15 px-1 text-[10px] tabular-nums">
              {annotations.length}
            </span>
          )}
        </button>

        {annotations.length > 0 && (
          <button
            type="button"
            onClick={() => setShowNotesPanel((v) => !v)}
            className={cn(
              "flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors",
              showNotesPanel
                ? "border-primary/50 bg-muted text-foreground"
                : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            Notes ({annotations.length})
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowLogs((v) => !v)}
          className={cn(
            "flex size-7 items-center justify-center rounded-md border transition-colors",
            showLogs
              ? "border-primary/50 bg-muted text-foreground"
              : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
          title="Console & Network logs"
        >
          <Bug className="size-3.5" />
        </button>

        {loadedUrl && (
          <button
            type="button"
            onClick={() => void window.desktopAPI.openExternal(loadedUrl)}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Open in default browser"
          >
            <ExternalLink className="size-3.5" />
          </button>
        )}
      </div>

      {/* Live Burner previews strip (when any sbx preview is running) */}
      {burnerPreviews.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-muted/25 px-3 py-1 text-xs">
          <span className="font-medium text-muted-foreground">SBX Previews:</span>
          {burnerPreviews.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => navigate(p.url)}
              className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] text-foreground hover:border-primary/50 hover:bg-muted"
            >
              {p.name} ({p.port})
            </button>
          ))}
          <button
            type="button"
            onClick={() => void loadBurnerPreviews()}
            className="ml-auto flex items-center gap-1 text-muted-foreground hover:text-foreground"
            title="Refresh SBX previews"
          >
            <RefreshCw className="size-3" />
          </button>
        </div>
      )}

      {/* Main viewport + optional side Notes drawer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {loadedUrl ? (
            <webview
              ref={webviewRef as unknown as React.RefObject<never>}
              src={loadedUrl}
              partition={PREVIEW_PARTITION}
              className="h-full w-full flex-1 bg-white"
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <Globe className="size-10 text-muted-foreground/40" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">Multica Embedded Browser</p>
                <p className="max-w-md text-xs text-muted-foreground">
                  Enter a URL above (e.g. a Burner preview on 127.0.0.1:181XX) or let agents drive this tab with{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono">multica-browser</code>.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {["http://127.0.0.1:4300", "http://127.0.0.1:4400", "http://127.0.0.1:4321"].map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => navigate(u)}
                    className="rounded-md border border-border bg-card px-2.5 py-1 font-mono text-xs text-foreground hover:bg-muted"
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Floating annotation editor */}
          {editor && (
            <div
              className="absolute z-30 rounded-lg border border-border bg-popover p-1 shadow-lg"
              style={{ left: editor.x, top: editor.y }}
            >
              <NoteEditor
                initialNote=""
                onSave={handleSaveNote}
                onCancel={() => setEditor(null)}
              />
            </div>
          )}
        </div>

        {/* Annotations side panel */}
        {showNotesPanel && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-card">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <span className="text-xs font-semibold">
                Tab Annotations ({annotations.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleCopyAllNotes}
                  className="flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  title="Copy as Markdown"
                >
                  <Copy className="size-3" />
                  Copy MD
                </button>
                <button
                  type="button"
                  onClick={() => setShowNotesPanel(false)}
                  className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
              {annotations.map((item) => (
                <div
                  key={item.id}
                  className="space-y-1.5 rounded-md border border-border bg-background p-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-[11px] font-medium text-primary">
                      &lt;{item.tag}&gt;
                      {item.componentName ? ` · ${item.componentName}` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAnnotations((prev) => prev.filter((a) => a.id !== item.id))
                      }
                      className="text-muted-foreground hover:text-destructive"
                      title="Delete note"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                  <p className="text-foreground">{item.note}</p>
                  <p className="truncate font-mono text-[10px] text-muted-foreground">
                    {item.selector}
                  </p>
                  {item.screenshotDataUrl && (
                    <img
                      src={item.screenshotDataUrl}
                      alt="Element capture"
                      className="max-h-28 w-full rounded border border-border object-contain bg-muted/30"
                    />
                  )}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Console / Network bottom drawer */}
      {showLogs && (
        <div className="flex h-48 shrink-0 flex-col border-t border-border bg-card">
          <div className="flex items-center gap-2 border-b border-border px-3 py-1 text-xs">
            <button
              type="button"
              onClick={() => setLogsTab("console")}
              className={cn(
                "rounded px-2 py-0.5 font-medium",
                logsTab === "console"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Console ({consoleLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setLogsTab("network")}
              className={cn(
                "rounded px-2 py-0.5 font-medium",
                logsTab === "network"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Network ({networkLogs.length})
            </button>
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">
              pageId: {tabKey}
            </span>
            <button
              type="button"
              onClick={() => setShowLogs(false)}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 font-mono text-[11px]">
            {logsTab === "console" ? (
              consoleLogs.length === 0 ? (
                <p className="text-muted-foreground">No console logs captured yet.</p>
              ) : (
                consoleLogs.map((entry, idx) => (
                  <div
                    key={idx}
                    className={cn(
                      "border-b border-border/40 py-0.5",
                      entry.level === "error" && "text-destructive",
                      entry.level === "warn" && "text-warning",
                    )}
                  >
                    <span className="mr-2 uppercase opacity-60">[{entry.level}]</span>
                    <span>{entry.message}</span>
                  </div>
                ))
              )
            ) : networkLogs.length === 0 ? (
              <p className="text-muted-foreground">No network requests captured yet.</p>
            ) : (
              networkLogs.map((entry, idx) => (
                <div
                  key={idx}
                  className={cn(
                    "flex items-center gap-2 border-b border-border/40 py-0.5",
                    (entry.statusCode >= 400 || entry.error) && "text-destructive",
                  )}
                >
                  <span className="w-10 shrink-0 font-semibold">{entry.statusCode || "ERR"}</span>
                  <span className="w-12 shrink-0 opacity-70">{entry.method}</span>
                  <span className="truncate">{entry.url}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
