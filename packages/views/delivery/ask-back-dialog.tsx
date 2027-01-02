"use client";

/** Going back with a question: to the task this one came from, or one before it. */

import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { usePassDraftStore } from "@multica/core/delivery/drafts";
import { useAskBack } from "@multica/core/delivery/mutations";
import type { AskBackResult, LinkIssue } from "@multica/core/delivery/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { useT } from "../i18n";
import { ChoiceList } from "./choice-list";
import { Failure, LinkedTask, Refused, useStillOpen, Waiting } from "./parts";
import { usePassing } from "./use-passing";

export interface AskBackDialogProps {
  issueId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}

export function AskBackDialog({ issueId, open, onOpenChange, onOpenChangeComplete }: AskBackDialogProps) {
  const { t } = useT("delivery");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(($) => $.ask.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.ask.lead)}</DialogDescription>
        </DialogHeader>
        <AskBody key={issueId} issueId={issueId} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function AskBody({ issueId, onClose }: { issueId: string; onClose: () => void }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const query = useQuery(issueDetailOptions(wsId, issueId));
  const passing = usePassing(query.data);
  const ask = useAskBack(issueId);
  const draft = usePassDraftStore((s) => s.drafts[issueId]);
  const change = usePassDraftStore((s) => s.change);
  const sending = useRef(false);
  const stillOpen = useStillOpen();

  if (ask.data) return <Asked result={ask.data} onClose={onClose} />;
  if (query.isPending || passing.pending) return <Waiting />;
  if (!passing.canAskBack) {
    return <Refused onClose={onClose}>{passing.supported ? t(($) => $.ask.nowhere) : t(($) => $.pass.unsupported)}</Refused>;
  }

  const links = passing.links!;
  const direct = links.came_from.findLast((l) => l.kind === "passed" || l.kind === "finding")!;
  // The one it came from first, then those further back.
  const earlier: LinkIssue[] = links.path.filter((task) => task.relation === "before" && task.id !== direct.source?.id).reverse();
  const choices = [
    {
      value: "",
      title: direct.source
        ? `${direct.source.identifier} ${direct.source.title}`
        : t(($) => $.ask.gone, { studio: direct.from_studio?.name || direct.from_studio?.workflow_name || "" }),
      hint: direct.source ? direct.from_studio?.name : t(($) => $.ask.gone_hint),
    },
    ...earlier.map((task) => ({ value: task.id, title: `${task.identifier} ${task.title}` })),
  ];
  const chosen = choices.some((c) => c.value === draft?.askedId) ? draft!.askedId! : "";
  const question = draft?.question ?? "";
  const submit = () => {
    if (!question.trim() || sending.current || ask.isPending) return;
    sending.current = true;
    ask
      .mutateAsync({ question: question.trim(), ...(chosen ? { issue_id: chosen } : {}) })
      .catch(() => void (stillOpen.current || toast.error(t(($) => $.ask.failed))))
      .finally(() => (sending.current = false));
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {choices.length > 1 ? (
        <ChoiceList
          label={t(($) => $.ask.whom)}
          value={chosen}
          disabled={ask.isPending}
          choices={choices}
          onChange={(askedId) => change(issueId, { askedId })}
        />
      ) : direct.source ? (
        <LinkedTask task={direct.source} onOpen={onClose} />
      ) : (
        <p className="text-label text-muted-foreground">{choices[0]!.title}</p>
      )}
      <Textarea
        autoFocus
        rows={4}
        aria-label={t(($) => $.ask.question)}
        placeholder={t(($) => $.ask.question)}
        value={question}
        disabled={ask.isPending}
        onChange={(event) => change(issueId, { question: event.target.value })}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {ask.isError && <Failure error={ask.error}>{t(($) => $.ask.failed)}</Failure>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t(($) => $.cancel)}
        </Button>
        <Button type="submit" disabled={!question.trim() || ask.isPending}>
          {t(($) => $.ask.send)}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Asked({ result, onClose }: { result: AskBackResult; onClose: () => void }) {
  const { t } = useT("delivery");
  return (
    <>
      <div role="status" className="flex flex-col gap-1 text-label">
        <p>{result.created ? t(($) => $.ask.done_new) : t(($) => $.ask.done)}</p>
        {result.reopened && <p>{t(($) => $.ask.reopened)}</p>}
        {result.waiting && <p>{t(($) => $.ask.waiting)}</p>}
      </div>
      <LinkedTask task={result.link.target} onOpen={onClose} />
      <DialogFooter>
        <Button autoFocus onClick={onClose}>
          {t(($) => $.close)}
        </Button>
      </DialogFooter>
    </>
  );
}
