"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { panelViewsOptions, usePanelStore, usePanelViewMutations, type PanelPlace, type PanelView } from "@multica/core/panel";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@multica/ui/components/ui/tabs";
import { CodeXml, LayoutGrid, Plus, RotateCcw, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { useT } from "../i18n";
import { useWindowHost } from "../window";
import { AskBar } from "./ask-bar";
import { BlockGrid } from "./block-grid";
import { CatalogDialog } from "./catalog-dialog";
import { FreePage } from "./free-page";
import { PanelContextProvider } from "./panel-context";
import { PanelHeader } from "./panel-header";
import { RecipeEditor } from "./recipe-editor";
import { useAnswer, useSay } from "./use-ask";
import { useMainAgent } from "./use-main-agent";
import { useViewEdits } from "./use-view-edits";
import { addBlock, freeTitle, newsOf, panelTabs, selectedTab, type PanelTab } from "./view-model";
import { BLOCKS } from "./blocks/registry";

const NO_VIEWS: PanelView[] = [];
const HIGHLIGHT_MS = 1_500;

/** "Alt changed this view": the line and a short light on it. */
function ChangeLine({ agent, onUndo, onDismiss }: { agent: string; onUndo: (() => void) | null; onDismiss: () => void }) {
  const { t } = useT("panel");
  const [lit, setLit] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setLit(false), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" className="relative mx-4 mt-2 flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-caption">
      <span aria-hidden className={cn("pointer-events-none absolute inset-0 rounded-lg bg-brand/10 ring-1 ring-brand/55 transition-opacity duration-260 motion-reduce:transition-none", !lit && "opacity-0")} />
      <span className="min-w-0 flex-1 truncate">{t(($) => $.changed.by, { agent })}</span>
      {onUndo && (
        <Button size="xs" variant="ghost" onClick={onUndo}>
          {t(($) => $.changed.undo)}
        </Button>
      )}
      <IconButton size="icon-xs" label={t(($) => $.changed.dismiss)} onClick={onDismiss}>
        <X />
      </IconButton>
    </div>
  );
}

/** The right panel: the main agent, the views of what the center shows, and the field that asks for more. */
export function RightPanel({ place }: { place: PanelPlace }) {
  const wsId = useWorkspaceId();
  const { t } = useT("panel");
  const host = useWindowHost();
  const agent = useMainAgent(wsId, place);
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: views = NO_VIEWS } = useQuery(panelViewsOptions(wsId));
  const { create } = usePanelViewMutations();

  const choice = usePanelStore((s) => s.tab);
  const setTab = usePanelStore((s) => s.setTab);
  const seen = usePanelStore((s) => s.seen);
  const see = usePanelStore((s) => s.see);
  const setAsk = usePanelStore((s) => s.setAsk);

  const tabs = panelTabs(views, place);
  const tab = selectedTab(choice, tabs);
  const tabLabel = (of: PanelTab) => {
    if (of.key === "overview") return t(($) => $.tab.overview);
    if (of.key === "place" && place.kind !== "overview") return t(($) => $.tab[place.kind as Exclude<PanelPlace["kind"], "overview">]);
    return of.view?.title ?? "";
  };
  const edits = useViewEdits(tab, tabLabel(tab));

  // An answer is shown where it landed: the usual view it takes the place of, or its own tab.
  const showView = useCallback(
    (view: PanelView) => setTab(view.slot === "overview" ? "overview" : view.slot ? "place" : view.id),
    [setTab],
  );
  const say = useSay(wsId, agent);
  const { ask, answer, dismiss } = useAnswer(wsId, views, showView);

  const [catalog, setCatalog] = useState(false);
  const [recipe, setRecipe] = useState<string | null>(null);
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);

  const view = tab.view;
  const by = view ? newsOf(view, seen[view.id]) : null;
  const author = by ? agents.find((a) => a.id === by)?.name : undefined;
  // Leaving a view is having seen its change.
  const latest = useRef<PanelView | null>(null);
  latest.current = view;
  useEffect(
    () => () => {
      if (latest.current) see(latest.current.id, latest.current.revision);
    },
    [tab.key, see],
  );

  const context = { wsId, place, agent, say: (content: string) => say(content).then(() => {}) };

  const request = async (asked: string) => {
    if (!agent) return;
    const before = Object.fromEntries(views.map((v) => [v.id, v.revision]));
    const message = t(($) => $.ask.message, { text: asked, place: `${place.kind}${place.id ? ` ${place.id}` : ""}` });
    const { sessionId, taskId } = await say(message);
    dismiss();
    setAsk({ agentId: agent.id, sessionId, taskId, text: asked, place, before });
  };

  const newView = () => {
    setCatalog(false);
    create.mutateAsync({ title: freeTitle(t(($) => $.tab.new), views), slot: null, place_kind: "overview", kind: "blocks", blocks: [] }).then(
      (made) => {
        if (!made) return;
        see(made.id, made.revision);
        setTab(made.id);
      },
      (error: Error) => toast.error(t(($) => $.edit.failed), { description: error.message }),
    );
  };

  const restore = view?.slot ? t(($) => $.edit.restore) : t(($) => $.edit.delete_view);
  const page = view?.kind === "page";

  return (
    <PanelContextProvider value={context}>
      <aside aria-label={t(($) => $.title)} className="flex h-full min-h-0 w-full min-w-0 flex-col">
        {agent && <PanelHeader wsId={wsId} agent={agent} />}
        <Tabs value={tab.key} onValueChange={(key) => setTab(String(key))} className="min-h-0 flex-1 gap-0">
          <div className="mx-4 mt-3 shrink-0 overflow-x-auto border-b border-surface-border">
            <TabsList variant="line" className="gap-0">
              {tabs.map((of) => (
                <TabsTrigger key={of.key} value={of.key} className="max-w-40 flex-none px-2 text-label">
                  <span className="truncate">{tabLabel(of)}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <div className="flex h-8 shrink-0 items-center gap-1 px-4">
            <p className="min-w-0 flex-1 truncate text-caption text-muted-foreground/70">{!page && recipe !== tab.key && t(($) => $.edit.hint)}</p>
            {view && (
              <IconButton size="icon-xs" label={restore} onClick={() => edits.remove(view)}>
                {view.slot ? <RotateCcw /> : <X />}
              </IconButton>
            )}
            {!page && (
              <IconButton size="icon-xs" label={t(($) => $.catalog.title)} onClick={() => setCatalog(true)}>
                <Plus />
              </IconButton>
            )}
            <IconButton
              size="icon-xs"
              label={t(($) => $.recipe.title)}
              aria-pressed={recipe === tab.key}
              onClick={() => setRecipe(recipe === tab.key ? null : tab.key)}
            >
              <CodeXml />
            </IconButton>
          </div>
          {view && author && (
            <ChangeLine
              key={`${view.id}:${view.revision}`}
              agent={author}
              onUndo={view.can_undo ? () => void edits.undo(view).then(dismiss) : null}
              onDismiss={() => {
                see(view.id, view.revision);
                dismiss();
              }}
            />
          )}
          <TabsContent
            key={tab.key}
            value={tab.key}
            className={cn(
              "flex min-h-0 flex-col overflow-y-auto px-4 pt-px",
              // The list fades out at the bottom; a free page keeps its edge.
              page ? "pb-4" : "pb-5 [mask-image:linear-gradient(to_bottom,black_calc(100%-18px),transparent)]",
            )}
          >
            {recipe === tab.key ? (
              <RecipeEditor
                view={view ?? { title: tabLabel(tab), kind: "blocks", blocks: edits.blocks, html: null }}
                onApply={edits.write}
                onClose={() => setRecipe(null)}
              />
            ) : page ? (
              <FreePage html={view.html ?? ""} title={view.title} className="min-h-80 flex-1" />
            ) : (
              <BlockGrid key={tab.key} blocks={edits.blocks} onChange={edits.writeBlocks} />
            )}
            {(ask || answer) && (
              <div role="status" className="mt-2 rounded-xl px-3 py-2 text-caption ring-1 ring-surface-border">
                {ask ? (
                  <>
                    <p className="flex items-center gap-2">
                      <LayoutGrid className="size-3.5 shrink-0 animate-pulse text-brand motion-reduce:animate-none" />
                      <span className="min-w-0 flex-1">{t(($) => $.ask.waiting, { agent: agents.find((a) => a.id === ask.agentId)?.name ?? "" })}</span>
                    </p>
                    <p className="truncate text-muted-foreground">{ask.text}</p>
                  </>
                ) : (
                  <p className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">{t(($) => $.ask.no_view, { agent: agents.find((a) => a.id === answer!.agentId)?.name ?? "" })}</span>
                    {host && (
                      <Button size="xs" variant="ghost" onClick={() => host.open({ kind: "chat", id: answer!.sessionId })}>
                        {t(($) => $.ask.open_chat)}
                      </Button>
                    )}
                    <IconButton size="icon-xs" label={t(($) => $.changed.dismiss)} onClick={dismiss}>
                      <X />
                    </IconButton>
                  </p>
                )}
              </div>
            )}
          </TabsContent>
        </Tabs>
        {agent && <AskBar kind={place.kind} agent={agent.name} text={text} onText={setText} onAsk={request} busy={!!ask} inputRef={field} />}
      </aside>
      <CatalogDialog
        open={catalog}
        onOpenChange={setCatalog}
        blocks={edits.blocks}
        agent={agent?.name ?? null}
        onAdd={(type) => {
          edits.writeBlocks(addBlock(edits.blocks, type, BLOCKS[type].size));
          setCatalog(false);
          toast(t(($) => $.catalog.done));
        }}
        onRequest={(label) => {
          setText(t(($) => $.ask.block, { name: label }));
          setCatalog(false);
          requestAnimationFrame(() => field.current?.focus());
        }}
        onNewView={newView}
      />
    </PanelContextProvider>
  );
}
