"use client";

// Asks an agent to change the work, as a comment on the task, so everybody sees
// what was asked. What was typed stays until the server has it.

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCreateComment } from "@multica/core/issues/mutations";
import { useReviewQueueStore } from "@multica/core/review-queue";
import { isImeComposing } from "@multica/core/utils";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Send } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { useT } from "../i18n";
import { agentMention } from "../projects/components/plan/plan-actions";

export function AskChange({
  issueId,
  identifier,
  defaultAgentId,
  onSent,
  children,
}: {
  issueId: string;
  identifier: string;
  /** The agent that did the work, offered first. */
  defaultAgentId: string | null;
  onSent: () => void;
  /** The label of the button. */
  children: ReactNode;
}) {
  const { t } = useT("review");
  const wsId = useWorkspaceId();
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const usable = agents.filter((agent) => !agent.archived_at);
  const send = useCreateComment(issueId);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const text = useReviewQueueStore((s) => s.drafts[issueId] ?? "");
  const setText = useReviewQueueStore((s) => s.setDraft);
  const agent = usable.find((one) => one.id === (picked ?? defaultAgentId)) ?? usable[0];
  const ready = !!agent && text.trim() !== "" && !send.isPending;

  const submit = () => {
    if (!ready) return;
    send.mutate(
      { content: `${agentMention(agent)} ${text.trim()}` },
      {
        onSuccess: () => {
          setText(issueId, "");
          setOpen(false);
          toast.success(t(($) => $.ask.sent, { agent: agent.name }));
          onSent();
        },
      },
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="sm" variant="ghost" />}>{children}</PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-96 max-w-[calc(100vw-2rem)] gap-2 p-3">
        {usable.length === 0 ? (
          <p className="text-caption text-muted-foreground">{t(($) => $.ask.no_agent)}</p>
        ) : (
          <>
            <label className="flex items-center gap-2 text-caption text-muted-foreground">
              {t(($) => $.ask.to)}
              <Select items={usable.map((one) => ({ value: one.id, label: one.name }))} value={agent?.id ?? null} onValueChange={(value) => setPicked(value as string | null)}>
                <SelectTrigger size="sm" aria-label={t(($) => $.ask.to)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {usable.map((one) => (
                    <SelectItem key={one.id} value={one.id}>
                      {one.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <Textarea
              autoFocus
              value={text}
              onChange={(event) => setText(issueId, event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || isImeComposing(event)) return;
                event.preventDefault();
                submit();
              }}
              aria-label={t(($) => $.ask.label)}
              placeholder={t(($) => $.ask.placeholder)}
              className="max-h-60 text-label md:text-label"
            />
            {send.isError ? (
              <p role="alert" className="text-caption text-destructive">
                {t(($) => $.ask.failed)}
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-muted-foreground">{t(($) => $.ask.sent_as, { issue: identifier })}</span>
              <Button size="sm" disabled={!ready} onClick={submit}>
                <Send />
                {send.isError ? t(($) => $.ask.retry) : t(($) => $.ask.send)}
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
