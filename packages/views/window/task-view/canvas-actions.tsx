"use client";

/**
 * Task-scoped actions beside a live design canvas:
 * - "Read my notes on this frame": posts one message in the task's chat
 *   through the same path as any comment (steering any running agent so no
 *   second agent starts), disabled when 0 notes are known cheaply.
 * - "Approve": two-phase person-only sign-off — approves in the design canvas
 *   first with the exact seen `expectedUpdatedAt`, then moves the task by its
 *   workflow. Handles 409 stale versions, partial failures (retrying only the
 *   task move), double-clicks, a task moved by someone else meanwhile, and
 *   warns about canvas automations. On the last step of a studio that another
 *   follows, the task does not move: the dialog that passes it on opens.
 * - The move to the step that follows in the task's lane, without an approval.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  parseCanvasLocation,
  sanitizeCanvasText,
  type CanvasFrameSummary,
  type CanvasSelectionSnapshot,
} from "@multica/core/design-canvas";
import { useAuthStore } from "@multica/core/auth";
import { workflowForLane } from "@multica/core/factory/task-steps";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { useCreateComment } from "@multica/core/issues/mutations";
import { issueTasksOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { startedByMove, stepExits } from "@multica/core/projects/plan";
import { projectDetailOptions } from "@multica/core/projects/queries";
import type { AgentTask, Issue, IssueStatus } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { agentListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { ArrowRight, PencilLine, Send, Stamp, TriangleAlert } from "@multica/ui/icons";
import { toast } from "sonner";
import { titleLinkPayload } from "../../common/title-link";
import { openPassTask } from "../../delivery/open";
import { PassTaskButton } from "../../delivery/pass-buttons";
import { usePassing } from "../../delivery/use-passing";
import { useLocale, useT } from "../../i18n";
import { useTaskHold, useTaskWorkflow } from "../../issues/components/task-flow";
import { useStatusLabel } from "../../issues/utils/status-label";
import { useDesignCanvasHost } from "../../platform";
import { agentMention } from "../../projects/components/plan/plan-actions";
import { addressTo, chatStanding } from "../../task-chat/standing";
import { useStepExits } from "../../task-chat/step-exits";
import { useTaskCanvasEntry, useTaskCanvasLiveStore } from "./canvas-live-context-store";
import { overviewOptions } from "./use-design-docs";
import { useGuardedMove } from "./use-guarded-move";

const NO_TASKS: AgentTask[] = [];
const ACTIVE_RUN_STATUSES = new Set<AgentTask["status"]>(["running"]);

/**
 * Send one message to the task's chat through the same comment mutation path,
 * steering any active run on this task so no second agent is started.
 */
export function useSendTaskChatMessage(issue: Issue, guest: boolean) {
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const { getActorName } = useActorName();
  const { categoryOf } = useIssueStatuses(wsId);
  const workflow = useTaskWorkflow(issue);
  const held = !!useTaskHold(wsId, issue.id);
  const { data: timeline = [] } = useQuery(issueTimelineOptions(issue.id));
  const { data: tasks = NO_TASKS } = useQuery({ ...issueTasksOptions(issue.id), enabled: !guest });
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));
  const { mutateAsync: createComment, isPending } = useCreateComment(issue.id);
  const inFlightRef = useRef(false);

  const closed = ["done", "closed"].includes(categoryOf(issue.status)) || issue.status === "backlog";
  const step = workflowStep(workflow, issue.status) ?? null;

  const standing = useMemo(
    () =>
      chatStanding({
        issue,
        step,
        idle: closed,
        timeline,
        tasks,
        agents,
        squads,
        userId: userId ?? null,
        guest,
        asking: false,
        held,
      }),
    [issue, step, closed, timeline, tasks, agents, squads, userId, guest, held],
  );

  const send = useCallback(
    async (rawBody: string): Promise<boolean> => {
      if (guest || !userId || !rawBody.trim() || inFlightRef.current) return false;
      inFlightRef.current = true;
      try {
        const target = standing.target;
        const targetName = target ? getActorName(target.type, target.id) : "";
        const mention =
          target?.mention && target.usable
            ? agentMention({ type: target.type, id: target.id, name: targetName })
            : null;
        const content = mention ? addressTo(rawBody, mention) : rawBody;
        // Steer any running task on this issue so the message enters the active
        // run instead of spawning a second agent.
        const steerTaskIds = tasks
          .filter((task) => ACTIVE_RUN_STATUSES.has(task.status))
          .map((task) => task.id);

        await createComment({
          content,
          steerTaskIds: steerTaskIds.length > 0 ? steerTaskIds : undefined,
          authorId: userId,
        });
        return true;
      } finally {
        inFlightRef.current = false;
      }
    },
    [guest, userId, standing.target, getActorName, tasks, createComment],
  );

  return { send, isPending };
}

function encodeParens(href: string): string {
  return href.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function formatRevisionTime(updatedAt: number, locale: string): string {
  if (!updatedAt || !Number.isFinite(updatedAt)) return "—";
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date(updatedAt));
  } catch {
    return String(updatedAt);
  }
}

export interface CanvasTaskActionsProps {
  issue: Issue;
  /** Optional explicit selection; defaults to the live store entry for this issue. */
  canvasUrl?: string;
  selection?: CanvasSelectionSnapshot | null;
  /** True when viewing a past step or as a guest. */
  readOnly?: boolean;
  guest?: boolean;
  /** Disable actions while the canvas surface is offline or crashed. */
  surfaceUnavailable?: boolean;
  /** Optional override for sending a chat message (defaults to `useSendTaskChatMessage`). */
  onSendMessage?: (content: string) => Promise<boolean>;
  /** Called when approval or a 409 conflict returns a newer frame revision. */
  onFrameUpdated?: (frame: CanvasFrameSummary) => void;
  /** Another decision comes first: none of these is the main button. */
  quiet?: boolean;
  className?: string;
}

/**
 * The sign-off of the frame in hand, the same wherever it is offered: what the
 * canvas shows now, whether it can be approved, and the dialog that does it.
 */
export function useCanvasApproval(
  issue: Issue,
  {
    canvasUrl: propCanvasUrl,
    selection: propSelection,
    readOnly = false,
    guest = false,
    surfaceUnavailable: surfaceGone = false,
    onFrameUpdated,
  }: Pick<CanvasTaskActionsProps, "canvasUrl" | "selection" | "readOnly" | "guest" | "surfaceUnavailable" | "onFrameUpdated"> = {},
) {
  const wsId = useWorkspaceId();
  const host = useDesignCanvasHost();
  const { categoryOf } = useIssueStatuses(wsId);
  const workflow = useTaskWorkflow(issue);
  const stored = useTaskCanvasEntry(issue.id);
  const updateStoredFrame = useTaskCanvasLiveStore((s) => s.updateFrame);
  // What the person saw when they asked to approve: nothing that changes behind the dialog changes it.
  const [approving, setApproving] = useState<ApprovalSeen | null>(null);

  const canvasUrl = propCanvasUrl ?? stored?.canvasUrl ?? null;
  const selection = propSelection !== undefined ? propSelection : (stored?.selection ?? null);
  const frame = selection?.frame ?? null;
  const signedOut = Boolean(selection?.signedOut);
  const surfaceUnavailable = surfaceGone || !!stored?.unavailable;

  const nextStatus = stepExits(workflow && workflowForLane(workflow, issue.lane_key, issue.status), issue.status, (status) => categoryOf(status) === "closed").next;
  const { ends, merge, pending } = useStepExits(issue, workflow, []);
  const { goesOn, pending: reading } = usePassing(issue);
  const passes = ends && !merge && goesOn && !readOnly && !guest;
  // Approving could finish a task that another studio waits for: not before that is known.
  const known = !pending && !(ends && reading);
  const ownCanvasId = canvasUrl ? parseCanvasLocation(canvasUrl, canvasUrl)?.canvasId : undefined;

  // Approval is strictly person-only, requires an exact seen revision and a workflow next step.
  const canApprove =
    !readOnly &&
    !guest &&
    !surfaceUnavailable &&
    !signedOut &&
    Boolean(host.approveFrame) &&
    Boolean(canvasUrl) &&
    // A person can walk to another canvas of the same site: its frames are not this project's.
    selection?.location?.canvasId === ownCanvasId &&
    Boolean(frame) &&
    typeof frame?.updatedAt === "number" &&
    frame.updatedAt >= 0 &&
    known &&
    (passes || Boolean(nextStatus));
  const approved = isApprovedFrame(frame);

  return {
    selection,
    signedOut,
    surfaceUnavailable,
    nextStatus,
    /** The step ends its studio's work and another studio follows. */
    passes,
    ends,
    /** Whether the end of the step is known: the code that is not in, the studio that follows. */
    known,
    approved,
    canApprove,
    /** The frame is what waits for the person; once approved, where the task is passed on it is the passing. */
    toApprove: canApprove && !(passes && approved),
    ask: () => {
      const next = passes ? null : nextStatus;
      if (canApprove && canvasUrl && frame && next !== undefined) setApproving({ canvasUrl, frame, from: issue.status, next });
    },
    dialog: approving && (
      <CanvasApproveDialog
        issue={issue}
        seen={approving}
        onClose={() => setApproving(null)}
        onFrameUpdated={(updated) => {
          updateStoredFrame(issue.id, updated);
          onFrameUpdated?.(updated);
        }}
      />
    ),
  };
}

export function CanvasTaskActions({
  issue,
  canvasUrl,
  selection: propSelection,
  readOnly = false,
  guest = false,
  surfaceUnavailable: surfaceGone = false,
  onSendMessage,
  onFrameUpdated,
  quiet = false,
  className,
}: CanvasTaskActionsProps) {
  const { t } = useT("factory");
  const { send: defaultSend, isPending: sendingDefault } = useSendTaskChatMessage(issue, guest);
  const [sendingNotes, setSendingNotes] = useState(false);
  const { selection, signedOut, surfaceUnavailable, nextStatus, passes, ends, known, approved, canApprove, toApprove, ask, dialog } = useCanvasApproval(issue, {
    canvasUrl,
    selection: propSelection,
    readOnly,
    guest,
    surfaceUnavailable: surfaceGone,
    onFrameUpdated,
  });
  const frame = selection?.frame ?? null;
  const frameId = selection?.location?.frameId ?? null;
  const frameHref = selection?.href ?? null;

  const noteCount = frame?.noteCount;
  const noNotesKnown = noteCount === 0;
  const notesDisabled =
    readOnly ||
    guest ||
    surfaceUnavailable ||
    signedOut ||
    !frameId ||
    !frameHref ||
    noNotesKnown ||
    sendingNotes ||
    sendingDefault;

  const handleReadNotes = async () => {
    if (notesDisabled || !frameHref) return;
    setSendingNotes(true);
    try {
      const label = sanitizeCanvasText(frame?.name, 120) || t(($) => $.view.canvas.plain_frame);
      const link = titleLinkPayload(label, encodeParens(frameHref)).text;
      const body = `${link}\n\n${t(($) => $.view.canvas.read_notes_message)}`;
      const ok = onSendMessage ? await onSendMessage(body) : await defaultSend(body);
      if (ok) {
        toast.success(t(($) => $.view.canvas.read_notes_sent));
      } else {
        toast.error(t(($) => $.view.canvas.read_notes_failed));
      }
    } catch {
      toast.error(t(($) => $.view.canvas.read_notes_failed));
    } finally {
      setSendingNotes(false);
    }
  };

  if (guest) return null;

  return (
    <div data-slot="canvas-task-actions" className={className ?? "flex shrink-0 items-center gap-1.5"}>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={notesDisabled}
        onClick={() => void handleReadNotes()}
        title={noNotesKnown ? t(($) => $.view.canvas.no_notes) : t(($) => $.view.canvas.read_notes)}
      >
        <PencilLine aria-hidden className="size-3.5" />
        <span className="sr-only @3xl/canvas:not-sr-only @6xl/header:not-sr-only">{t(($) => $.view.canvas.read_notes)}</span>
        {typeof noteCount === "number" && noteCount > 0 && (
          <span className="rounded-full bg-warning/15 px-1.5 text-micro tabular-nums text-warning">
            {noteCount}
          </span>
        )}
      </Button>

      {!readOnly && !passes && known && nextStatus && <NextStepButton issue={issue} next={nextStatus} ends={ends} />}

      {!(passes && approved) && (
        <Button
          type="button"
          // One main button: the passing, where there is no frame to approve first.
          variant={quiet || (passes && !toApprove) ? "outline" : "default"}
          size="xs"
          disabled={!canApprove}
          title={nextStatus || passes ? undefined : t(($) => $.view.canvas.no_next_step)}
          onClick={ask}
        >
          <Stamp aria-hidden className="size-3.5" />
          <span>{t(($) => $.view.canvas.approve)}</span>
        </Button>
      )}

      {passes && <PassTaskButton issue={issue} size="xs" variant={quiet || toApprove ? "outline" : "default"} />}

      {dialog}
    </div>
  );
}

/** Sends the task to the step that follows in its lane, named as the workspace names it. */
function NextStepButton({ issue, next, ends }: { issue: Issue; next: string; /** It finishes the task. */ ends: boolean }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const { getActorName } = useActorName();
  const workflow = useTaskWorkflow(issue);
  const { data: project } = useQuery({
    ...projectDetailOptions(wsId, issue.project_id ?? ""),
    enabled: !!issue.project_id,
  });
  const { move } = useGuardedMove(issue);
  const [moving, setMoving] = useState(false);
  const inFlightRef = useRef(false);

  const starts = startedByMove({
    workflow,
    issue,
    status: next,
    lead: project ? { type: project.lead_type, id: project.lead_id } : null,
    isParked,
    closes: (key) => ["done", "closed"].includes(categoryOf(key)),
  });
  const step = stepName(next as IssueStatus);

  const go = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setMoving(true);
    try {
      const result = await move(issue.status, next);
      if (result.moved) toast.success(t(($) => $.view.canvas.moved, { step }));
      else toast.warning(t(($) => $.view.canvas.moved_elsewhere, { step: stepName(result.current as IssueStatus) }));
    } catch {
      toast.error(t(($) => $.view.canvas.move_failed, { step }));
    } finally {
      inFlightRef.current = false;
      setMoving(false);
    }
  };

  const label = starts
    ? t(($) => $.view.canvas.start_step, { step })
    : t(($) => $.view.canvas.move_to_step, { step });
  const agent = starts
    ? t(($) => $.view.canvas.starts_agent, { agent: getActorName(starts.type, starts.id) })
    : null;

  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      data-slot="canvas-next-step"
      className="min-w-0 max-w-56"
      disabled={moving}
      aria-busy={moving}
      title={agent ? `${label} · ${agent}` : label}
      onClick={() => void go()}
    >
      {ends ? <Send aria-hidden className="size-3.5" /> : <ArrowRight aria-hidden className="size-3.5" />}
      <span className="truncate @max-5xl/header:sr-only">
        {label}
      </span>
    </Button>
  );
}

/** Signed off in its canvas, in the version on screen. */
export const isApprovedFrame = (frame: CanvasFrameSummary | null | undefined) =>
  frame?.approval?.category === "approved" || frame?.approval?.category === "done";

export interface ApprovalSeen {
  canvasUrl: string;
  frame: CanvasFrameSummary;
  /** The step the task was on. */
  from: string;
  /** The one that followed it; null where the task is passed on to another studio instead. */
  next: string | null;
}

type ApprovePhase =
  | "confirm"
  | "approving-canvas"
  | "stale-version"
  | "canvas-failed"
  | "moving-task"
  | "task-move-failed"
  | "moved-elsewhere";

export function CanvasApproveDialog({
  issue,
  seen,
  onClose,
  onFrameUpdated,
}: {
  issue: Issue;
  seen: ApprovalSeen;
  onClose: () => void;
  onFrameUpdated?: (frame: CanvasFrameSummary) => void;
}) {
  const { t } = useT("factory");
  const locale = useLocale();
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const host = useDesignCanvasHost();
  const queryClient = useQueryClient();
  const { read, move } = useGuardedMove(issue);
  // Kept from the moment the dialog opened, like the button that opened it read them.
  const [{ canvasUrl, from, next }] = useState(seen);

  const [seenFrame, setSeenFrame] = useState<CanvasFrameSummary>(seen.frame);
  const [phase, setPhase] = useState<ApprovePhase>("confirm");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canvasApproved, setCanvasApproved] = useState(false);
  const inFlightRef = useRef(false);
  const shownRef = useRef(true);
  useEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
    };
  }, []);

  const busy = phase === "approving-canvas" || phase === "moving-task";
  const targetStepLabel = next === null ? "" : stepName(next as IssueStatus);
  const displayName = sanitizeCanvasText(seenFrame.name, 120) || t(($) => $.view.canvas.plain_frame);

  const stop = (at: ApprovePhase, message: string) => {
    setPhase(at);
    setErrorMessage(message);
    // The view under the dialog can leave with the task's step: say it anyway.
    if (!shownRef.current) toast.error(message);
  };

  const movedElsewhere = (current: string, approved: boolean) => {
    const step = stepName(current as IssueStatus);
    stop(
      "moved-elsewhere",
      approved
        ? t(($) => $.view.canvas.approve_moved_elsewhere, { step })
        : t(($) => $.view.canvas.approve_moved_before, { step }),
    );
  };

  /** The status this canvas calls approved; the canvas chooses when its list cannot be read. */
  const approvedStatus = async () => {
    const canvasId = parseCanvasLocation(canvasUrl, canvasUrl)?.canvasId;
    if (!host.readCanvasFrames || !canvasId) return undefined;
    const overview = await queryClient.fetchQuery(overviewOptions(host, canvasUrl, canvasId)).catch(() => null);
    return overview?.frameStatuses.find((status) => status.category === "approved")?.id;
  };

  const moveTask = async () => {
    if (next === null) {
      toast.success(t(($) => $.view.canvas.approve_done_passing));
      onClose();
      return openPassTask(issue.id);
    }
    setPhase("moving-task");
    setErrorMessage(null);
    try {
      const result = await move(from, next);
      if (!result.moved) return movedElsewhere(result.current, true);
      toast.success(t(($) => $.view.canvas.approve_done, { step: targetStepLabel }));
      onClose();
    } catch {
      stop("task-move-failed", t(($) => $.view.canvas.approve_task_failed, { step: targetStepLabel }));
    }
  };

  const approve = async () => {
    if (inFlightRef.current || !host.approveFrame) return;
    inFlightRef.current = true;
    try {
      // The canvas said yes already: only the task is left to move.
      if (canvasApproved) return await moveTask();
      setPhase("approving-canvas");
      setErrorMessage(null);

      const now = await read().catch(() => null);
      if (!now) return stop("canvas-failed", t(($) => $.view.canvas.approve_task_unread));
      if (now.status !== from) return movedElsewhere(now.status, false);

      const result = await host
        .approveFrame({
          canvasUrl,
          frameId: seenFrame.id,
          expectedUpdatedAt: seenFrame.updatedAt,
          statusId: await approvedStatus(),
        })
        .catch(() => ({ ok: false as const, kind: "offline" as const, error: undefined }));

      if (!result.ok) {
        if (result.kind === "conflict" && result.currentFrame) {
          setSeenFrame(result.currentFrame);
          onFrameUpdated?.(result.currentFrame);
          return stop("stale-version", t(($) => $.view.canvas.approve_stale));
        }
        return stop(
          "canvas-failed",
          result.kind === "signed-out"
            ? t(($) => $.view.canvas.signed_out_short)
            : result.kind === "forbidden"
              ? t(($) => $.view.canvas.approve_forbidden)
              : result.kind === "busy" || result.kind === "conflict"
                ? t(($) => $.view.canvas.approve_busy)
                : result.error || t(($) => $.view.canvas.approve_canvas_failed),
        );
      }

      // Recorded first, so a failure of the second half retries only the move.
      setSeenFrame(result.frame);
      setCanvasApproved(true);
      onFrameUpdated?.(result.frame);
      // What leaves is read from the canvas: this frame counts as approved there.
      const canvasId = parseCanvasLocation(canvasUrl, canvasUrl)?.canvasId;
      if (next === null && host.readCanvasFrames && canvasId) {
        await queryClient.fetchQuery({ ...overviewOptions(host, canvasUrl, canvasId), staleTime: 0 }).catch(() => null);
      }
      await moveTask();
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !busy && !open && onClose()}>
      <DialogContent className="sm:max-w-md" aria-label={t(($) => $.view.canvas.approve_title)}>
        <DialogHeader>
          <DialogTitle>{t(($) => $.view.canvas.approve_title)}</DialogTitle>
          <DialogDescription>{next === null ? t(($) => $.view.canvas.approve_lead_passing) : t(($) => $.view.canvas.approve_lead, { step: targetStepLabel })}</DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-md border bg-muted/40 p-3 text-caption">
          <dt className="text-muted-foreground">{t(($) => $.view.canvas.approve_frame_label)}</dt>
          <dd dir="auto" className="min-w-0 truncate font-medium text-foreground">
            {displayName}
          </dd>
          <dt className="text-muted-foreground">{t(($) => $.view.canvas.approve_version_label)}</dt>
          <dd className="tabular-nums text-foreground">
            {formatRevisionTime(seenFrame.updatedAt, locale)}
          </dd>
          {next !== null && (
            <>
              <dt className="text-muted-foreground">{t(($) => $.view.canvas.approve_next_label)}</dt>
              <dd className="font-medium text-foreground">{targetStepLabel}</dd>
            </>
          )}
        </dl>

        <div
          role="note"
          className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-caption text-foreground"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <p>{t(($) => $.view.canvas.approve_automation_warning)}</p>
        </div>

        {phase === "stale-version" && (
          <div
            role="alert"
            className="rounded-md border border-warning/50 bg-warning/10 p-3 text-caption text-foreground"
          >
            <p className="font-medium">{errorMessage}</p>
            <p className="mt-1 text-muted-foreground">
              {t(($) => $.view.canvas.approve_stale_hint, {
                time: formatRevisionTime(seenFrame.updatedAt, locale),
              })}
            </p>
          </div>
        )}

        {(phase === "canvas-failed" || phase === "task-move-failed" || phase === "moved-elsewhere") && errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-caption text-destructive"
          >
            {errorMessage}
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={onClose}
          >
            {phase === "moved-elsewhere" ? t(($) => $.view.canvas.close) : t(($) => $.edit.cancel)}
          </Button>
          {phase === "moved-elsewhere" ? null : phase === "task-move-failed" ? (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void approve()}
            >
              {t(($) => $.view.canvas.approve_retry_move, { step: targetStepLabel })}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void approve()}
            >
              <Stamp aria-hidden className="size-3.5" />
              {phase === "stale-version"
                ? t(($) => $.view.canvas.approve_new_version)
                : t(($) => $.view.canvas.approve)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
