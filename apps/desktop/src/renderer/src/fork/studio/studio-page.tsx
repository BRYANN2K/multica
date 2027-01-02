// A studio with one task in hand: its line and its steps over the chat and the
// viewer, the rail that says what the viewer shows, and the studio's other
// tasks at the foot.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { stepView } from "@multica/core/factory/step-view";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { issuePullRequestsOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueEnvironmentsOptions } from "@multica/core/issues/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { shortcutMatchesEvent, useShortcut } from "@multica/core/shortcuts";
import { useStudioStore, type StudioSide } from "@multica/core/window";
import type { FactoryWorkflow, Issue } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { AppWindow, Folder, GitBranch, Globe, Maximize2, Minimize2, ScrollText, SquareTerminal } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActionShortcutKeycaps } from "@multica/views/common/shortcut-keycaps";
import { useDossierLiveContext } from "@multica/views/dossier";
import { useT } from "@multica/views/i18n";
import { useTaskStepLabel } from "@multica/views/issues/utils/step-label";
import { useNavigation } from "@multica/views/navigation";
import { TaskChat, useWaitsForMe } from "@multica/views/task-chat";
import { useWindowHost } from "@multica/views/window";
import { StudioRail, type RailItem } from "@multica/views/window/studio";
import { AgentBar, StepActions, StudioTaskHeader, TaskMapSwitch, TaskSplit } from "@multica/views/window/studio-task";
import { StepBar, StepMark, TaskStrip, Trail, useTaskStepBar } from "@multica/views/window/task-frame";
import { AfterTheFact, shownPull, TaskCentre, useCentreKind, useTaskCanvasLiveContext } from "@multica/views/window/task-view";
import { issueWorkOptions } from "../shared/queries";
import { useBesideTab } from "../window/frame";
import { mapHref, startHref, studioHref, taskHref, taskPageHref } from "./addresses";
import { shownIn, taskToolId, useStudioPage, type Shown } from "./store";
import { BrowserTool, ChangesTool, FilesTool, TerminalTool } from "./tools";

/** Where typing, an open menu or a dialog keep Escape for themselves. */
const OWN_ESCAPE = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]';
const TOOLS: readonly Shown[] = ["changes", "files", "browser", "terminal"];

/** The tool a kind of view already is. */
const SHOWS: Partial<Record<ReturnType<typeof stepView>, Shown>> = { changes: "changes", preview: "browser" };

interface StudioPageProps {
  issue: Issue;
  projectId: string;
  workflowId: string;
  /** A comment the address points at. */
  highlightCommentId?: string;
}

/** What is beside the chat, whether the strip stands, and every way to change them. */
function useSides(issue: Issue, workflowId: string) {
  // Worked out before it is written down: no tool starts for a task it gives way to.
  const waits = useWaitsForMe(issue);
  const shown = useStudioPage((state) => shownIn(state, issue.id, workflowId, waits));
  const enter = useStudioPage((state) => state.enter);
  const leave = useStudioPage((state) => state.leave);
  useLayoutEffect(() => enter(issue.id, workflowId, waits), [enter, issue.id, workflowId, waits]);
  useLayoutEffect(() => leave, [leave]);
  const show = useStudioPage((state) => state.show);
  const layout = useStudioStore((state) => state.layouts[workflowId]);
  const setSide = useStudioStore((state) => state.setSide);
  const setWidth = useStudioStore((state) => state.setWidth);
  const browserChat = useStudioStore((state) => state.browserChat[issue.id] ?? false);
  const setBrowserChat = useStudioStore((state) => state.setBrowserChat);
  const stored = layout?.side ?? "split";
  const aside = useBesideTab()?.url.includes(`/browser/${taskToolId(issue.id)}`) ?? false;
  // A page is read large: the chat is beside it only when asked for.
  const large = shown === "browser" && !aside;
  const side: StudioSide = stored === "chat" ? "chat" : large ? (browserChat ? "split" : "view") : stored;

  const onSide = useCallback(
    (next: StudioSide) => {
      if (next === "chat" || !large) return setSide(workflowId, next);
      if (stored === "chat") setSide(workflowId, "split");
      setBrowserChat(issue.id, next === "split");
    },
    [issue.id, large, setBrowserChat, setSide, stored, workflowId],
  );
  /** Show it, unfolding the viewer when the chat had the whole room. */
  const open = useCallback(
    (next: Shown) => {
      show(next);
      if (stored === "chat") setSide(workflowId, "split");
    },
    [setSide, show, stored, workflowId],
  );
  const toggleChat = useCallback(
    () => setSide(workflowId, stored === "chat" ? "split" : "chat"),
    [setSide, stored, workflowId],
  );
  return {
    shown,
    side,
    onSide,
    open,
    toggleChat,
    openChat: () => side === "view" && onSide("split"),
    width: layout?.width,
    onWidth: (width: number | undefined) => setWidth(workflowId, width),
  };
}

/** The passed step looked at, in the bar, the chat and the view at once. */
function useLook(issue: Issue) {
  const look = useStudioPage((state) => state.look);
  const lookAt = useStudioPage((state) => state.lookAt);
  // Written down with where the task was: once it moves, the look is over.
  const lookedAt = look?.issueId === issue.id && look.status === issue.status ? look.step : null;
  const onLook = useCallback(
    (step: string | null) =>
      lookAt(step && step !== issue.status ? { issueId: issue.id, status: issue.status, step } : null),
    [issue.id, issue.status, lookAt],
  );
  return { lookedAt, onLook };
}

/** Whether what the folded viewer shows is not what was last seen in it. */
function useChanged(issueId: string, folded: boolean, signature: string | null): boolean {
  const [seen, setSeen] = useState<{ issueId: string; signature: string | null }>({ issueId, signature });
  // Followed while it is in sight, and from the first thing known of a task.
  if (seen.issueId !== issueId || ((!folded || seen.signature === null) && seen.signature !== signature)) {
    setSeen({ issueId, signature });
  }
  return folded && seen.issueId === issueId && seen.signature !== null && signature !== null && seen.signature !== signature;
}

export function StudioPage({ issue, projectId, workflowId, highlightCommentId }: StudioPageProps) {
  const { t } = useT("window");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const stepName = useTaskStepLabel(issue);
  const host = useWindowHost();
  const { shown, side, onSide, open, toggleChat, openChat, width, onWidth } = useSides(issue, workflowId);
  const { lookedAt, onLook } = useLook(issue);
  const dossierContext = useDossierLiveContext(issue.id);
  const liveContext = useTaskCanvasLiveContext(issue.id) ?? dossierContext;
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const begins = !guest && !!workflows?.find((workflow) => workflow.id === workflowId)?.starting_points?.length;
  // Tasks are born in the first studio of the project's pipeline, or in the only one there is.
  const pipeline = useQuery(projectPipelineOptions(wsId, projectId));
  const first = pipeline.data?.studios[0]?.workflow_id;
  const birthplace = first === undefined || first === workflowId;
  const kind = useCentreKind(issue, lookedAt);
  // A guest sees no code, no run and no environment.
  const tool = !guest && TOOLS.includes(shown) ? shown : null;
  const folded = side === "chat";

  const look = (step: string | null) => {
    onLook(step);
    // The step is read in the view: a tool gives way to it, a chat alone stays alone.
    if (step && shown !== "view") useStudioPage.getState().show("view");
  };

  // The page answers the menu, the search and the window's shortcuts while it is in front.
  useLayoutEffect(() => {
    useStudioPage.getState().setPage({ open, toggleChat });
    return () => useStudioPage.getState().setPage(null);
  }, [open, toggleChat]);

  // A link to a comment is read in the chat, whatever had taken its place.
  const landed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (highlightCommentId === landed.current) return;
    landed.current = highlightCommentId;
    if (highlightCommentId) openChat();
  });

  const toggle = useShortcut("toggleChat");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (toggle && shortcutMatchesEvent(toggle, event)) {
        // First, and alone: elsewhere the same keys lead to the chats.
        event.preventDefault();
        event.stopPropagation();
        toggleChat();
      } else if (event.key === "Escape" && tool && !folded && !(event.target as Element | null)?.closest?.(OWN_ESCAPE)) {
        event.preventDefault();
        event.stopPropagation();
        open("view");
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggle, toggleChat, tool, folded, open]);

  const pulls = useQuery({ ...issuePullRequestsOptions(issue.id), enabled: !guest });
  const environments = useQuery({ ...issueEnvironmentsOptions(wsId, issue.id), enabled: !guest });
  const work = useQuery({ ...issueWorkOptions(issue.identifier), enabled: !guest });
  const pull = shownPull(pulls.data?.pull_requests ?? []);
  const branch = work.data?.[0]?.branch ?? pull?.branch ?? undefined;
  const changed = useChanged(
    issue.id,
    folded,
    kind === null || (!guest && (pulls.isPending || environments.isPending))
      ? null
      : JSON.stringify([
          issue.status,
          kind,
          issue.updated_at,
          pull && [pull.state, pull.changed_files, pull.diff_head_sha],
          environments.data?.environments.map((env) => [env.id, env.state]),
        ]),
  );
  const count = pull?.changed_files || work.data?.reduce((sum, { uncommitted }) => sum + uncommitted, 0) || 0;
  const running = host?.terminals.some((terminal) => terminal.id === taskToolId(issue.id)) ?? false;

  // The view may already be the tool asked for: the first press says so, the second opens it apart.
  const told = useRef("");
  const pick = (next: Shown) => {
    if (!folded && shown === next) return onSide("chat");
    const key = `${issue.id}:${kind}:${next}`;
    // Work that is only in a folder here is shown by the tool alone.
    const same = kind && SHOWS[kind] === next && (next !== "changes" || !!pull || !work.data?.length);
    if (!folded && shown === "view" && same && told.current !== key) {
      told.current = key;
      toast.info(t(($) => $.rail.shown), { description: t(($) => $.rail.shown_again) });
      document.querySelector<HTMLElement>("[data-rail='view']")?.focus();
      return;
    }
    open(next);
  };
  const size = "size-4";
  const { steps } = useTaskStepBar(issue);
  const step = steps?.find((entry) => entry.key === (lookedAt ?? issue.status));
  const stepIcon = step ? <StepMark statusKey={step.key} category={step.category} icon={step.icon} className={size} /> : <AppWindow className={size} />;
  const item = (id: Shown, label: string, icon: ReactNode, more?: Partial<RailItem>): RailItem => ({
    id,
    label,
    icon,
    lit: !folded && (tool ?? (shown === "sheet" ? "sheet" : "view")) === id,
    onSelect: () => pick(id),
    ...more,
  });
  const last = tool ?? (shown === "sheet" ? "sheet" : "view");
  const items = [
    item("view", t(($) => $.rail.step, { step: stepName(lookedAt ?? issue.status) }), stepIcon),
    item("sheet", t(($) => $.rail.sheet), <ScrollText className={size} />),
    ...(guest
      ? []
      : [
          item("changes", t(($) => $.rail.changes), <GitBranch className={size} />, {
            separated: true,
            count,
            ...(count ? { notice: t(($) => $.rail.changes_count, { count }) } : {}),
          }),
          item("files", t(($) => $.rail.files), <Folder className={size} />),
          item("browser", t(($) => $.rail.browser), <Globe className={size} />),
          item("terminal", t(($) => $.rail.terminal), <SquareTerminal className={size} />, running ? { dot: "live", notice: t(($) => $.rail.running) } : {}),
        ]),
  ].map((entry) => (changed && entry.id === last ? { ...entry, dot: "changed" as const, notice: t(($) => $.rail.changed) } : entry));

  const goTo = (identifier: string) => push(taskHref(paths, identifier));
  const large = side === "view" && tool === "browser";

  return (
    <div data-slot="studio-page" className="flex h-full min-h-0 min-w-0 flex-col">
      <StudioTaskHeader
        switcher={<TaskMapSwitch mode="task" onMode={() => push(mapHref(paths, projectId, workflowId, issue.identifier))} />}
        issue={issue}
        onTitle={() => open(shown === "sheet" && !folded ? "view" : "sheet")}
        trail={
          <Trail
            issueId={issue.id}
            onOpen={(studio) => {
              const task = studio.from ?? studio.to;
              if (task) goTo(task.identifier);
              else push(studioHref(paths, projectId, studio.workflowId));
            }}
          />
        }
        // Looking back is reading: what the step can do is offered on the step itself.
        actions={
          <StepActions
            issue={issue}
            canvas={kind === "canvas"}
            looking={lookedAt !== null}
            onNewTask={begins && !pipeline.isPending ? () => push(startHref(paths, projectId, workflowId)) : undefined}
            birthplace={birthplace}
          />
        }
      />
      <StepBar issueId={issue.id} lookedAt={lookedAt} onLook={look} />
      <div className="flex min-h-0 flex-1">
        <TaskSplit
          side={side}
          onSide={onSide}
          width={width}
          onWidth={onWidth}
          chat={
            <TaskChat
              issueId={issue.id}
              liveContext={liveContext}
              lookedStepKey={lookedAt}
              selectedStepId={null}
              onStepSelect={(step) => look(step.statusKey === issue.status ? null : step.statusKey)}
              highlightCommentId={highlightCommentId}
              taskHref={taskPageHref(paths, issue.identifier)}
              banner={
                lookedAt && (folded || shown !== "view") ? (
                  <AfterTheFact looked={stepName(lookedAt)} current={stepName(issue.status)} onBack={() => onLook(null)} />
                ) : null
              }
              headerActions={
                <IconButton
                  size="icon-sm"
                  label={folded ? t(($) => $.task.panel_back) : t(($) => $.task.chat_full)}
                  shortcut={<ActionShortcutKeycaps action="toggleChat" />}
                  aria-pressed={folded}
                  onClick={toggleChat}
                >
                  {folded ? <Minimize2 /> : <Maximize2 />}
                </IconButton>
              }
              className="min-h-0 flex-1"
            />
          }
          view={
            <>
              {/* Behind a tool the view stays as it was left. */}
              <div inert={tool !== null} className={cn("min-h-0 min-w-0 flex-1 flex-col", tool ? "hidden" : "flex")}>
                <TaskCentre
                  issueId={issue.id}
                  lookedAt={lookedAt}
                  onLook={onLook}
                  sheet={shown === "sheet"}
                  onSheetChange={(sheet) => open(sheet ? "sheet" : "view")}
                  onOpenChat={openChat}
                  // The header and the chat hold them.
                  actionsElsewhere
                  fullFrame={side === "view"}
                  onFullFrameChange={(full) => onSide(full ? "view" : "split")}
                />
              </div>
              {!folded && tool === "changes" && <ChangesTool key={issue.id} issue={issue} branch={branch} pull={pulls.isPending ? "pending" : pull ? "open" : "none"} />}
              {!folded && tool === "files" && <FilesTool key={issue.id} issue={issue} />}
              {!folded && tool === "browser" && <BrowserTool key={issue.id} issue={issue} projectId={projectId} />}
              {!folded && tool === "terminal" && <TerminalTool key={issue.id} issue={issue} projectId={projectId} />}
              {side === "view" && !large && (
                <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center *:pointer-events-auto">
                  <AgentBar issueId={issue.id} onOpenChat={() => onSide("split")} />
                </div>
              )}
            </>
          }
        />
        <StudioRail items={items} />
      </div>
      {!large && (
        <TaskStrip
          projectId={projectId}
          workflowId={workflowId}
          selectedId={issue.id}
          onSelect={(_, identifier) => goTo(identifier)}
          onReselect={() => open("sheet")}
        />
      )}
    </div>
  );
}
