"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { issueKeys } from "@multica/core/issues/queries";
import { useSendBackStore } from "@multica/core/panel";
import type { Issue, IssueStatus } from "@multica/core/types";
import { generateUUID, isImeComposing } from "@multica/core/utils";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { Undo2 } from "@multica/ui/icons";
import { escapeMarkdownLabel } from "../../../editor/utils/escape-markdown-label";
import { useT } from "../../../i18n";
import { useStatusLabel } from "../../utils/status-label";
import { laneOf, useTaskWorkflow } from "../task-flow";

/** The steps of the task's way that come before the one it is in, nearest first. */
function useEarlierSteps(issue: Issue): IssueStatus[] {
  const workflow = useTaskWorkflow(issue);
  if (!workflow) return [];
  const lane = laneOf(workflow, issue)?.key;
  const path = workflow.steps
    .filter((step) => !lane || !step.lane_keys?.length || step.lane_keys.includes(lane) || step.status_key === issue.status)
    .map((step) => step.status_key as IssueStatus);
  return path.slice(0, Math.max(0, path.indexOf(issue.status))).reverse();
}

/** "Send back to…" in the task's own menu. Nothing when there is no step to go back to. */
export function SendBackItems({ issue }: { issue: Issue }) {
  const { t } = useT("tasks");
  const labelOf = useStatusLabel(useWorkspaceId());
  const ask = useSendBackStore((s) => s.ask);
  const steps = useEarlierSteps(issue);
  if (steps.length === 0) return null;
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Undo2 aria-hidden />
          {t(($) => $.task.send_back_menu)}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {steps.map((status) => (
            <DropdownMenuItem key={status} onClick={() => ask(issue.id, status)}>
              {labelOf(status)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
    </>
  );
}

/** Asks why, keeps the reason on the task as a comment, then moves the task. */
export function SendBackDialog({ issue }: { issue: Issue }) {
  const target = useSendBackStore((s) => (s.target?.issueId === issue.id ? s.target : null));
  const close = useSendBackStore((s) => s.close);
  // A question asked on one task does not wait on the next one.
  useEffect(() => close, [issue.id, close]);
  return target ? <Ask issue={issue} status={target.status} onClose={close} /> : null;
}

/**
 * One send back, at most one run: the move decides whether there is one, so the
 * comment is told to wake nobody, neither the one it names nor the task's owner.
 */
function Ask({ issue, status, onClose }: { issue: Issue; status: IssueStatus; onClose: () => void }) {
  const { t } = useT("tasks");
  const { t: tCommon } = useT("common");
  const labelOf = useStatusLabel(useWorkspaceId());
  const { getActorName } = useActorName();
  const workflow = useTaskWorkflow(issue);
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const reason = useSendBackStore((s) => s.drafts[issue.id]?.reason ?? "");
  const setDraft = useSendBackStore((s) => s.setDraft);
  const draftNow = () => useSendBackStore.getState().drafts[issue.id];
  const [notMoved, setNotMoved] = useState(false);
  const send = useMutation({
    // Offline it fails and says so, rather than waiting and moving the task later.
    networkMode: "always",
    mutationFn: async (content: string) => {
      setNotMoved(false);
      if (content) {
        const woken = await api.previewCommentTriggers(issue.id, content);
        const owner = issue.assignee_type === "agent" && issue.assignee_id ? [issue.assignee_id] : [];
        const named = [...content.matchAll(/mention:\/\/agent\/([^)]+)/g)].map((match) => match[1]!);
        const quiet = [...new Set([...woken.agents.map((agent) => agent.id), ...owner, ...named])];
        // Sent again after a failure, the same words are posted once. Other words are another comment.
        const before = draftNow()?.posted;
        const posted = before?.content === content ? before : { content, key: generateUUID() };
        setDraft(issue.id, { reason: draftNow()?.reason ?? "", posted });
        await api.createComment(issue.id, content, undefined, undefined, undefined, quiet, undefined, posted.key);
      }
      try {
        await api.updateIssue(issue.id, { status });
      } catch (error) {
        setNotMoved(true);
        throw error;
      }
    },
    onSuccess: () => {
      setDraft(issue.id, null);
      onClose();
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) }),
  });
  // The server's own answer to "does this move start a run", read before the move is made.
  const preview = useQuery({
    queryKey: issueKeys.issueTriggerPreview(`send-back:${issue.id}:${status}`),
    queryFn: () => api.previewIssueTrigger({ issueIds: [issue.id], status }),
    enabled: send.isIdle,
    retry: false,
    gcTime: 0,
  });
  const starts = preview.data?.triggers[0]?.agent_id;
  // Whoever takes the step it goes back to, else whoever the move starts, else whoever holds the task.
  const handler = workflow ? workflowStep(workflow, status)?.handler : undefined;
  const to =
    handler?.id && (handler.type === "agent" || handler.type === "squad")
      ? { type: handler.type, id: handler.id }
      : starts
        ? { type: "agent" as const, id: starts }
        : issue.assignee_id && (issue.assignee_type === "agent" || issue.assignee_type === "squad")
          ? { type: issue.assignee_type, id: issue.assignee_id }
          : null;
  const step = labelOf(status);
  const comment = () => {
    const text = reason.trim();
    if (!text) return "";
    const mention = to ? `[@${escapeMarkdownLabel(getActorName(to.type, to.id))}](mention://${to.type}/${to.id}) ` : "";
    return mention + text;
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !send.isPending && onClose()}>
      <DialogContent>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!send.isPending) send.mutate(comment());
          }}
        >
          <DialogHeader>
            <DialogTitle>{t(($) => $.task.send_back_to, { step })}</DialogTitle>
            {preview.data && (
              <DialogDescription>
                {starts ? t(($) => $.task.send_back_runs, { name: getActorName("agent", starts) }) : t(($) => $.task.send_back_quiet)}
              </DialogDescription>
            )}
          </DialogHeader>
          <Textarea
            autoFocus
            aria-label={t(($) => $.task.send_back_reason)}
            placeholder={t(($) => $.task.send_back_reason)}
            value={reason}
            onChange={(event) => setDraft(issue.id, { ...draftNow(), reason: event.target.value })}
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {send.isError && (
            <p role="alert" className="text-caption text-destructive">
              {notMoved ? t(($) => $.task.send_back_not_moved) : t(($) => $.task.send_back_failed)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={send.isPending} onClick={onClose}>
              {tCommon(($) => $.cancel)}
            </Button>
            <Button type="submit" disabled={send.isPending}>
              {t(($) => $.task.send_back)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
