// Asks an agent for something about the code on screen, as a comment on the
// issue: everybody sees what was asked, and the answer lands under it.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCreateComment } from "@multica/core/issues/mutations";
import { issueTasksOptions } from "@multica/core/issues/queries";
import { useReviewQueueStore } from "@multica/core/review-queue";
import { isImeComposing } from "@multica/core/utils";
import type { Agent, Issue } from "@multica/core/types";
import { Send } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { useT } from "@multica/views/i18n";
import { useAgents } from "../shared/agent-control";
import { Picker } from "../shared/picker";
import { useReviewStore } from "./review-store";

export type AskKind = "notes" | "merge";

/**
 * Who gets a request: the agent asked last time, else the one working on the
 * issue. Nobody is guessed for a merge: only some agents may do it.
 */
export function useAskedAgent(issue: Issue, kind: AskKind): { agents: Agent[]; agent: Agent | null; pick: (id: string) => void } {
  const wsId = useWorkspaceId();
  const agents = useAgents();
  const { data: tasks = [] } = useQuery(issueTasksOptions(issue.id));
  const asked = useReviewStore((state) => state.asked);
  const { setAsked } = useReviewStore.getState();
  const everywhere = `${wsId}:${kind}`;
  const here = `${issue.id}:${kind}`;
  const last = [...tasks].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.agent_id;
  const candidates =
    kind === "merge"
      ? [asked[everywhere]]
      : [asked[here], issue.assignee_type === "agent" ? issue.assignee_id : null, asked[everywhere], last];
  const known = new Map(agents.map((agent) => [agent.id, agent]));
  return {
    agents,
    agent: candidates.flatMap((id) => known.get(id ?? "") ?? [])[0] ?? null,
    pick: (id) => {
      setAsked(everywhere, id);
      setAsked(here, id);
    },
  };
}

const mention = ({ id, name }: Agent) => `[@${name.replace(/[\\[\]]/g, "\\$&")}](mention://agent/${id})`;

export function AskAgent({
  issue,
  kind,
  label,
  primary = false,
  suggestion = "",
  placeholder,
  hint,
  content,
  onSent,
  needsText = false,
}: {
  issue: Issue;
  kind: AskKind;
  label: (agent: string | null) => string;
  primary?: boolean;
  /** The request as first proposed. It can be rewritten before it goes. */
  suggestion?: string;
  placeholder: string;
  hint?: string;
  /** What follows the request in the comment. */
  content: () => string;
  onSent?: () => void;
  /** Nothing else says what is asked: words are needed. */
  needsText?: boolean;
}) {
  const { t } = useT("workbench");
  const { agents, agent, pick } = useAskedAgent(issue, kind);
  const send = useCreateComment(issue.id);
  const [open, setOpen] = useState(false);
  // Kept until it is sent: closing the box must lose nothing.
  const draftKey = `${issue.id}:${kind}`;
  const text = useReviewQueueStore((s) => s.drafts[draftKey] ?? "");
  const setDraft = useReviewQueueStore((s) => s.setDraft);
  const setText = (next: string) => setDraft(draftKey, next);
  // Notes say enough on their own; a merge is always asked for in words.
  const ready = Boolean(agent && (text.trim() || (kind === "notes" && !needsText)) && !send.isPending);

  const submit = () => {
    if (!agent || !ready) return;
    const request = [`${mention(agent)} ${text.trim()}`.trim(), content()].join("\n\n");
    send.mutate(
      { content: request },
      {
        onSuccess: () => {
          pick(agent.id);
          setText("");
          setOpen(false);
          toast.success(t(($) => $.review.has_it, { agent: agent.name, issue: issue.identifier }));
          onSent?.();
        },
        onError: () => toast.error(t(($) => $.review.did_not_get, { agent: agent.name })),
      },
    );
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && !text) setText(suggestion);
      }}
    >
      <PopoverTrigger render={<Button size="sm" variant={primary ? "default" : "outline"} />}>
        {label(agent?.name ?? null)}
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-96 gap-2 p-3">
        <div className="flex items-center gap-2 text-caption text-muted-foreground">
          {t(($) => $.review.to)}
          <Picker
            label={t(($) => $.review.agent_to_ask)}
            text={agent?.name ?? t(($) => $.review.choose_agent)}
            value={agent?.id}
            placeholder={t(($) => $.review.find_agent)}
            groups={[{ items: agents.map(({ id, name, description }) => ({ value: id, label: name, detail: description })) }]}
            onPick={pick}
          />
        </div>
        <Textarea
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || isImeComposing(event)) return;
            event.preventDefault();
            submit();
          }}
          aria-label={t(($) => $.review.your_request)}
          placeholder={placeholder}
          className="max-h-60 text-label md:text-label"
        />
        {hint ? <p className="text-caption text-warning">{hint}</p> : null}
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">{t(($) => $.review.sent_as, { issue: issue.identifier })}</span>
          <Button size="sm" disabled={!ready} onClick={submit}>
            <Send />
            {send.isPending ? t(($) => $.common.sending) : t(($) => $.common.send)}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
