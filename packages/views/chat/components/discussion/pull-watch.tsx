"use client";

import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check } from "@multica/ui/icons";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { useCancelChatWakeup } from "@multica/core/chat/mutations";
import {
  parseWatchSettings,
  repoOf,
  useWatchChatPullRequest,
  watchOf,
  watchOptions,
  type ChatPullRequest,
  type ChatPullRequestWatchInput,
} from "@multica/core/chat/pull-requests";
import { useWorkspaceId } from "@multica/core/hooks";
import type { ChatWakeup } from "@multica/core/types";
import { workspaceListOptions } from "@multica/core/workspace/queries";
import { HoldButton } from "@multica/ui/components/ui/hold-button";
import { Switch } from "@multica/ui/components/ui/switch";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";

const CHIP =
  "h-7 rounded-full border px-2.5 text-caption font-normal transition-colors duration-100 motion-reduce:transition-none disabled:opacity-50";
const CHIP_ON = "border-transparent bg-surface-selected text-foreground";
const CHIP_OFF = "border-surface-border bg-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground";

/** The switch that lets the agent keep watch, and what it may do by itself. */
export function PullWatch({
  pull,
  sessionId,
  agent,
  wakeups,
  say,
  what,
  canMerge,
}: {
  pull: ChatPullRequest;
  sessionId: string;
  agent: string;
  wakeups: readonly ChatWakeup[];
  say: ((text: string) => void) | null;
  what: { repo: string; number: number; sha: string };
  /** Already green: the button above merges now. */
  canMerge: boolean;
}) {
  const { t } = useT("chat");
  const id = useId();
  const wsId = useWorkspaceId();
  const { data: defaults } = useQuery({
    ...workspaceListOptions(),
    select: (all) => parseWatchSettings(all.find((ws) => ws.id === wsId)?.settings),
  });
  const hold = useDiscussionStore((s) => s.settings.holdToMerge);
  const change = useWatchChatPullRequest(sessionId);
  const cancel = useCancelChatWakeup();
  const wakeup = watchOf(wakeups, pull);
  const watch = wakeup ? watchOptions(wakeup) : null;
  const busy = change.isPending || cancel.isPending;
  const refused = (error: unknown) => {
    toast.error(t(($) => $.pull.watch_failed), { description: error instanceof Error ? error.message : undefined });
  };
  const set = (input: Omit<ChatPullRequestWatchInput, "repo" | "number">, onSuccess?: () => void) =>
    change.mutate({ repo: repoOf(pull), number: pull.number, ...input }, { onError: refused, onSuccess });
  // An approval is for one commit: after a new one, the chip is off again.
  const approved = watch?.mergeHead === pull.head_sha;

  return (
    <div className="border-t border-surface-border pt-3">
      <div className="flex min-w-0 items-center gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer text-label">
          <span className="font-medium">{watch ? t(($) => $.pull.watching, { agent }) : t(($) => $.pull.watch, { agent })}</span>
          <span className="block text-caption text-muted-foreground text-pretty">
            {wakeup?.last_check_note || t(($) => $.pull.watch_hint)}
          </span>
        </label>
        <Switch
          id={id}
          checked={watch !== null}
          disabled={busy}
          onCheckedChange={(on) => (on ? set({}) : wakeup && cancel.mutate({ sessionId, wakeupId: wakeup.id }, { onError: refused }))}
        />
      </div>
      {watch ? (
        <div role="group" aria-label={t(($) => $.pull.may, { agent })} className="mt-3 flex flex-wrap gap-1.5">
          <Chip on={watch.rerun > 0} disabled={busy} onChange={(on) => set({ rerun: on ? defaults?.rerun || 1 : 0 })}>
            {t(($) => $.pull.may_rerun, { count: watch.rerun || defaults?.rerun || 1 })}
          </Chip>
          <Chip on={watch.repair} disabled={busy} onChange={(repair) => set({ repair })}>
            {t(($) => $.pull.may_repair)}
          </Chip>
          {approved ? (
            <Chip on disabled={busy} onChange={() => set({ merge_head: "" })}>
              {t(($) => $.pull.may_merge)}
            </Chip>
          ) : say && !canMerge ? (
            <HoldButton
              variant="ghost"
              hold={hold}
              disabled={busy || !pull.head_sha}
              className={cn(CHIP, CHIP_OFF)}
              onConfirm={() => set({ merge_head: pull.head_sha }, () => say(t(($) => $.pull.say.merge_when_green, what)))}
            >
              {hold ? t(($) => $.pull.hold_to_approve) : t(($) => $.pull.may_merge)}
            </HoldButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Chip({ on, disabled, onChange, children }: { on: boolean; disabled: boolean; onChange: (on: boolean) => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(CHIP, "inline-flex items-center gap-1 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring", on ? CHIP_ON : CHIP_OFF)}
    >
      {on ? <Check aria-hidden className="size-3" /> : null}
      {children}
    </button>
  );
}
