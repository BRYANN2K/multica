"use client";

/**
 * Task-scoped actions beside a live design canvas:
 * - "Read my notes on this frame": posts one message in the task's chat
 *   through the same path as any comment (steering any running agent so no
 *   second agent starts), disabled when 0 notes are known cheaply.
 * - "Approve": two-phase person-only sign-off — approves in the design canvas
 *   first with the exact seen `expectedUpdatedAt`, then moves the task by its
 *   workflow. Handles 409 stale versions, partial failures (retrying only the
 *   task move), double-clicks, and warns about canvas automations.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  sanitizeCanvasText,
  type CanvasFrameSummary,
  type CanvasSelectionSnapshot,
} from "@multica/core/design-canvas";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { useCreateComment, useUpdateIssue } from "@multica/core/issues/mutations";
import { issueTasksOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { stepExits } from "@multica/core/projects/plan";
import type { AgentTask, Issue, IssueStatus, IssueWorkflow } from "@multica/core/types";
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
import { PencilLine, Stamp, TriangleAlert } from "@multica/ui/icons";
import { toast } from "sonner";
import { titleLinkPayload } from "../../common/title-link";
import { useLocale, useT } from "../../i18n";
import { useTaskHold, useTaskWorkflow } from "../../issues/components/task-flow";
import { useStatusLabel } from "../../issues/utils/status-label";
import { useDesignCanvasHost } from "../../platform";
import { agentMention } from "../../projects/components/plan/plan-actions";
import { addressTo, chatStanding } from "../../task-chat/standing";
import { useTaskCanvasEntry, useTaskCanvasLiveStore } from "./canvas-live-context-store";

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
  /** Approved status id when known from canvas status definitions. */
  approvedStatusId?: string;
  /** True when viewing a past step or as a guest. */
  readOnly?: boolean;
  guest?: boolean;
  /** Disable actions while the canvas surface is offline or crashed. */
  surfaceUnavailable?: boolean;
  /** Optional override for sending a chat message (defaults to `useSendTaskChatMessage`). */
  onSendMessage?: (content: string) => Promise<boolean>;
  /** Called when approval or a 409 conflict returns a newer frame revision. */
  onFrameUpdated?: (frame: CanvasFrameSummary) => void;
  className?: string;
}

export function CanvasTaskActions({
  issue,
  canvasUrl: propCanvasUrl,
  selection: propSelection,
  approvedStatusId,
  readOnly = false,
  guest = false,
  surfaceUnavailable = false,
  onSendMessage,
  onFrameUpdated,
  className,
}: CanvasTaskActionsProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const host = useDesignCanvasHost();
  const { categoryOf } = useIssueStatuses(wsId);
  const workflow = useTaskWorkflow(issue);
  const stored = useTaskCanvasEntry(issue.id);
  const updateStoredFrame = useTaskCanvasLiveStore((s) => s.updateFrame);
  const { send: defaultSend, isPending: sendingDefault } = useSendTaskChatMessage(issue, guest);
  const [sendingNotes, setSendingNotes] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);

  const canvasUrl = propCanvasUrl ?? stored?.canvasUrl ?? null;
  const selection = propSelection !== undefined ? propSelection : (stored?.selection ?? null);
  const frame = selection?.frame ?? null;
  const frameId = selection?.location?.frameId ?? null;
  const frameHref = selection?.href ?? null;
  const signedOut = Boolean(selection?.signedOut);

  const isAside = (status: string) => categoryOf(status) === "closed";
  const { next: nextStatus } = stepExits(workflow, issue.status, isAside);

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

  // Approval is strictly person-only, requires an exact seen revision and a workflow next step.
  const canApprove =
    !readOnly &&
    !guest &&
    !surfaceUnavailable &&
    !signedOut &&
    Boolean(host.approveFrame) &&
    Boolean(canvasUrl) &&
    Boolean(frame) &&
    typeof frame?.updatedAt === "number" &&
    frame.updatedAt >= 0 &&
    Boolean(nextStatus);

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

  const handleFrameUpdated = (updated: CanvasFrameSummary) => {
    updateStoredFrame(issue.id, updated);
    onFrameUpdated?.(updated);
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
        <span className="hidden @xl/canvas:inline">{t(($) => $.view.canvas.read_notes)}</span>
        {typeof noteCount === "number" && noteCount > 0 && (
          <span className="rounded-full bg-muted px-1.5 text-micro tabular-nums text-foreground">
            {noteCount}
          </span>
        )}
      </Button>

      <Button
        type="button"
        variant="default"
        size="xs"
        disabled={!canApprove}
        onClick={() => setApproveOpen(true)}
      >
        <Stamp aria-hidden className="size-3.5" />
        <span>{t(($) => $.view.canvas.approve)}</span>
      </Button>

      {approveOpen && canvasUrl && frame && nextStatus && (
        <CanvasApproveDialog
          open={approveOpen}
          onOpenChange={setApproveOpen}
          issue={issue}
          workflow={workflow}
          canvasUrl={canvasUrl}
          initialFrame={frame}
          nextStatus={nextStatus}
          approvedStatusId={approvedStatusId}
          onFrameUpdated={handleFrameUpdated}
        />
      )}
    </div>
  );
}

type ApprovePhase =
  | "confirm"
  | "approving-canvas"
  | "stale-version"
  | "canvas-failed"
  | "moving-task"
  | "task-move-failed";

export function CanvasApproveDialog({
  open,
  onOpenChange,
  issue,
  canvasUrl,
  initialFrame,
  nextStatus,
  approvedStatusId,
  onFrameUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  issue: Issue;
  workflow: IssueWorkflow | null;
  canvasUrl: string;
  initialFrame: CanvasFrameSummary;
  nextStatus: string;
  approvedStatusId?: string;
  onFrameUpdated?: (frame: CanvasFrameSummary) => void;
}) {
  const { t } = useT("factory");
  const locale = useLocale();
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const host = useDesignCanvasHost();
  const updateIssue = useUpdateIssue();

  const [seenFrame, setSeenFrame] = useState<CanvasFrameSummary>(initialFrame);
  const [phase, setPhase] = useState<ApprovePhase>("confirm");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canvasApproved, setCanvasApproved] = useState(false);
  const inFlightRef = useRef(false);

  const busy = phase === "approving-canvas" || phase === "moving-task";
  const targetStepLabel = stepName(nextStatus);
  const displayName = sanitizeCanvasText(seenFrame.name, 120) || t(($) => $.view.canvas.plain_frame);

  const moveTaskOnly = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPhase("moving-task");
    setErrorMessage(null);
    try {
      await updateIssue.mutateAsync({ id: issue.id, status: nextStatus as IssueStatus });
      toast.success(t(($) => $.view.canvas.approve_done, { step: targetStepLabel }));
      onOpenChange(false);
    } catch {
      setPhase("task-move-failed");
      setErrorMessage(t(($) => $.view.canvas.approve_task_failed, { step: targetStepLabel }));
    } finally {
      inFlightRef.current = false;
    }
  };

  const approveBoth = async () => {
    if (inFlightRef.current || !host.approveFrame) return;
    // If Phase 1 already succeeded, never approve in the canvas a second time.
    if (canvasApproved) {
      await moveTaskOnly();
      return;
    }
    inFlightRef.current = true;
    setPhase("approving-canvas");
    setErrorMessage(null);
    try {
      const result = await host.approveFrame({
        canvasUrl,
        frameId: seenFrame.id,
        expectedUpdatedAt: seenFrame.updatedAt,
        statusId: approvedStatusId,
      });

      if (!result.ok) {
        if (result.kind === "conflict") {
          let fresh = result.currentFrame;
          if (!fresh && host.readFrame) {
            const reread = await host.readFrame(canvasUrl, seenFrame.id, undefined, true);
            if (reread.ok) fresh = reread.frame;
          }
          if (fresh) {
            setSeenFrame(fresh);
            onFrameUpdated?.(fresh);
          }
          setPhase("stale-version");
          setErrorMessage(t(($) => $.view.canvas.approve_stale));
          return;
        }
        if (result.kind === "signed-out") {
          setPhase("canvas-failed");
          setErrorMessage(t(($) => $.view.canvas.signed_out_short));
          return;
        }
        setPhase("canvas-failed");
        setErrorMessage(result.error || t(($) => $.view.canvas.approve_canvas_failed));
        return;
      }

      // Phase 1 succeeded: record it so any failure in Phase 2 retries ONLY the task move.
      setSeenFrame(result.frame);
      setCanvasApproved(true);
      onFrameUpdated?.(result.frame);

      setPhase("moving-task");
      try {
        await updateIssue.mutateAsync({ id: issue.id, status: nextStatus as IssueStatus });
        toast.success(t(($) => $.view.canvas.approve_done, { step: targetStepLabel }));
        onOpenChange(false);
      } catch {
        setPhase("task-move-failed");
        setErrorMessage(t(($) => $.view.canvas.approve_task_failed, { step: targetStepLabel }));
      }
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md" aria-label={t(($) => $.view.canvas.approve_title)}>
        <DialogHeader>
          <DialogTitle>{t(($) => $.view.canvas.approve_title)}</DialogTitle>
          <DialogDescription>{t(($) => $.view.canvas.approve_lead, { step: targetStepLabel })}</DialogDescription>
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
          <dt className="text-muted-foreground">{t(($) => $.view.canvas.approve_next_label)}</dt>
          <dd className="font-medium text-foreground">{targetStepLabel}</dd>
        </dl>

        <div
          role="note"
          className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-caption text-foreground"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <p>{t(($) => $.view.canvas.approve_automation_warning)}</p>
        </div>

        {phase === "stale-version" && (
          <div
            role="alert"
            className="rounded-md border border-warning/50 bg-warning/10 p-2.5 text-caption text-foreground"
          >
            <p className="font-medium">{errorMessage}</p>
            <p className="mt-1 text-muted-foreground">
              {t(($) => $.view.canvas.approve_stale_hint, {
                time: formatRevisionTime(seenFrame.updatedAt, locale),
              })}
            </p>
          </div>
        )}

        {(phase === "canvas-failed" || phase === "task-move-failed") && errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-caption text-destructive"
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
            onClick={() => onOpenChange(false)}
          >
            {t(($) => $.edit.cancel)}
          </Button>
          {phase === "task-move-failed" ? (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void moveTaskOnly()}
            >
              {t(($) => $.view.canvas.approve_retry_move, { step: targetStepLabel })}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void approveBoth()}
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
