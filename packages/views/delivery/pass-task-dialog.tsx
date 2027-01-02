"use client";

/**
 * Passing a task on to another studio of its project: where it goes, what
 * leaves with it, what was not checked, then the linked task made there. One
 * dialog, opened from wherever a task is (`openPassTask`). A task that holds a
 * dossier is decided from it instead: what leaves is what the dossier says.
 */

import { useRef, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { contractCriteria, passingOf, receivedContract, sourcedValue, toLines, uncheckedOf } from "@multica/core/delivery/contract";
import { usePassDraftStore } from "@multica/core/delivery/drafts";
import { usePassIssue } from "@multica/core/delivery/mutations";
import type { ContractCriterion, ContractInput, PassResult } from "@multica/core/delivery/types";
import { isDossier } from "@multica/core/dossier";
import { issuePullRequestsOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { useWorkspacePaths, issueRouteRef } from "@multica/core/paths";
import type { ContractField, FactoryWorkflow, Issue, TimelineEntry } from "@multica/core/types";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Send, TriangleAlert } from "@multica/ui/icons";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { cn } from "@multica/ui/lib/utils";
import { PassOn } from "../dossier/pass-on";
import { FactorySelect } from "../factory/select";
import { useT } from "../i18n";
import { useCardCriteria } from "../issues/components/criteria/criteria-section";
import { useTaskStepLabel } from "../issues/utils/step-label";
import { useNavigation } from "../navigation";
import { useDesignHandoff } from "../window/task-view/use-design-handoff";
import { StepMark } from "../window/task-frame/step-mark";
import { ChoiceList } from "./choice-list";
import { FinishButton } from "./finish-button";
import { Failure, LinkedTask, Refused, useStillOpen, Waiting } from "./parts";
import { usePassing, type PassStudio } from "./use-passing";

const NO_TIMELINE: TimelineEntry[] = [];
/** The server takes no more in one contract. */
const MAX_LINKS = 50;
/** One line for each, said once. */
const lines = (...lists: (readonly string[] | undefined)[]) => [...new Set(lists.flatMap((list) => list ?? []))].join("\n");

export interface PassTaskDialogProps {
  issueId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}

export function PassTaskDialog({ issueId, open, onOpenChange, onOpenChangeComplete }: PassTaskDialogProps) {
  const { t } = useT("delivery");
  const { t: tDossier } = useT("dossier");
  const { data: issue } = useQuery(issueDetailOptions(useWorkspaceId(), issueId));
  const dossier = !!issue && isDossier(issue.description);
  const close = () => onOpenChange(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent className={cn("flex max-h-[85%] flex-col", dossier ? "overflow-y-auto sm:max-w-xl" : "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>{dossier ? tDossier(($) => $.pass.title) : t(($) => $.pass.title)}</DialogTitle>
          <DialogDescription>{dossier ? tDossier(($) => $.pass.lead) : t(($) => $.pass.lead)}</DialogDescription>
        </DialogHeader>
        {dossier ? <PassOn key={issueId} issue={issue} onDone={close} /> : <PassBody key={issueId} issueId={issueId} onClose={close} />}
      </DialogContent>
    </Dialog>
  );
}

function PassBody({ issueId, onClose }: { issueId: string; onClose: () => void }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const query = useQuery(issueDetailOptions(wsId, issueId));
  const passing = usePassing(query.data);
  const pass = usePassIssue(issueId);
  const issue = query.data;

  if (pass.data) return <Passed result={pass.data} studios={passing.studios} onClose={onClose} />;
  if (query.isError || passing.failed) {
    return (
      <Refused
        onClose={onClose}
        action={
          <Button
            onClick={() => {
              void query.refetch();
              passing.refetch();
            }}
          >
            {t(($) => $.retry)}
          </Button>
        }
      >
        {t(($) => $.pass.unreadable)}
      </Refused>
    );
  }
  if (!issue || passing.pending) return <Waiting />;
  if (!passing.canPass) {
    return (
      <Refused onClose={onClose}>
        {passing.guest
          ? t(($) => $.pass.guest)
          : !passing.supported
            ? t(($) => $.pass.unsupported)
            : t(($) => $.pass.nowhere)}
      </Refused>
    );
  }
  return <PassForm issue={issue} passing={passing} pass={pass} onClose={onClose} />;
}

type Passing = ReturnType<typeof usePassing>;

function PassForm({ issue, passing, pass, onClose }: { issue: Issue; passing: Passing; pass: ReturnType<typeof usePassIssue>; onClose: () => void }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const stepName = useTaskStepLabel(issue);
  const { categoryOf } = useIssueStatuses(wsId);
  const timeline = useQuery(issueTimelineOptions(issue.id));
  const pulls = useQuery(issuePullRequestsOptions(issue.id));
  const { rows } = useCardCriteria(issue, timeline.data ?? NO_TIMELINE);
  const design = useDesignHandoff(issue);
  const draft = usePassDraftStore((s) => s.drafts[issue.id]);
  const change = usePassDraftStore((s) => s.change);
  const sending = useRef(false);
  const stillOpen = useStillOpen();

  const received = receivedContract(passing.links?.came_from ?? []);
  const stated = contractCriteria(rows, received?.criteria);
  const criteria = stated.length > 0 ? stated : (received?.criteria ?? []);
  const { handedStatusKey, fields } = passingOf(passing.workflow);
  const closed = ["done", "closed"].includes(categoryOf(issue.status));
  const links = [
    ...(design.contract?.links ?? []),
    ...(pulls.data?.pull_requests ?? []).map((pr) => ({ label: `#${pr.number} ${pr.title}`, url: pr.html_url })),
  ]
    .slice(0, MAX_LINKS)
    .map((link) => ({ ...link, label: link.label.slice(0, 200) }));

  const target = passing.studios.find((s) => s.workflowId === draft?.workflowId) ?? passing.next ?? (passing.studios.length === 1 ? passing.studios[0] : undefined);
  const lanes = (passing.workflows.find((w) => w.id === target?.workflowId) as FactoryWorkflow | undefined)?.lanes ?? [];
  const lane = lanes.some((l) => l.key === draft?.laneKey) ? draft!.laneKey! : "";
  const decided = draft?.decided ?? lines(received?.decided, design.contract?.decided);
  const notChecked = draft?.notChecked ?? lines(uncheckedOf(criteria), design.contract?.not_checked);
  const fieldValue = (field: ContractField) =>
    draft?.fields?.[field.key] ?? (sourcedValue(field, design.contract?.links ?? []) || (received?.fields.find((f) => f.key === field.key)?.value ?? ""));
  // The text is the proof of what leaves: nothing goes before it was read.
  const loading = timeline.isPending || pulls.isLoading || design.loading;

  const submit = () => {
    if (!target || loading || sending.current || pass.isPending) return;
    sending.current = true;
    const values = Object.fromEntries(fields.map((f) => [f.key, fieldValue(f).trim()]).filter(([, value]) => value));
    const contract: ContractInput = {
      // Without criteria of its own the task keeps those it received.
      ...(stated.length > 0 ? { criteria: stated } : {}),
      decided: toLines(decided),
      not_checked: toLines(notChecked),
      links,
      fields: values,
    };
    pass
      .mutateAsync({ workflow_id: target.workflowId, ...(lane ? { lane_key: lane } : {}), contract })
      .catch(() => void (stillOpen.current || toast.error(t(($) => $.pass.failed))))
      .finally(() => (sending.current = false));
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (isImeComposing(event) || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        submit();
      }}
    >
      <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1">
        <ChoiceList
          label={t(($) => $.pass.where)}
          value={target?.workflowId ?? ""}
          disabled={pass.isPending}
          onChange={(workflowId) => change(issue.id, { workflowId })}
          choices={passing.studios.map((studio) => {
            const before = passing.links?.came_out.findLast((l) => l.kind === "passed" && l.to_studio?.workflow_id === studio.workflowId);
            return {
              value: studio.workflowId,
              title: studio.name,
              hint: before ? t(($) => $.pass.already, { id: before.target.identifier }) : undefined,
              mark: <StudioMark studio={studio} />,
            };
          })}
        />
        {lanes.length > 0 && (
          <label className="flex items-center justify-between gap-2 text-label">
            <span>{t(($) => $.pass.lane)}</span>
            <FactorySelect
              label={t(($) => $.pass.lane)}
              value={lane}
              disabled={pass.isPending}
              onChange={(laneKey) => change(issue.id, { laneKey })}
              options={[{ value: "", label: t(($) => $.pass.lane_any) }, ...lanes.map((l) => ({ value: l.key, label: l.name }))]}
            />
          </label>
        )}
        <section aria-label={t(($) => $.pass.contract)} className="flex flex-col gap-3 rounded-card border p-3">
          <h3 className="text-label font-semibold">{t(($) => $.pass.contract)}</h3>
          {loading ? (
            <Waiting />
          ) : (
            <>
              <Criteria criteria={criteria} />
              <Words
                label={t(($) => $.pass.decided)}
                value={decided}
                disabled={pass.isPending}
                onChange={(value) => change(issue.id, { decided: value })}
              />
              {fields.map((field) => (
                <Words
                  key={field.key}
                  label={field.name}
                  value={fieldValue(field)}
                  disabled={pass.isPending}
                  onChange={(value) => change(issue.id, { fields: { ...draft?.fields, [field.key]: value } })}
                />
              ))}
              <Words
                label={t(($) => $.pass.not_checked)}
                value={notChecked}
                disabled={pass.isPending}
                onChange={(value) => change(issue.id, { notChecked: value })}
              />
              {links.length > 0 && (
                <div className="flex flex-col gap-1 text-caption">
                  <span className="font-medium text-muted-foreground">{t(($) => $.pass.links)}</span>
                  {links.map((link) => (
                    <a key={link.url} href={link.url} target="_blank" rel="noreferrer noopener" className="truncate hover:underline">
                      {link.label}
                    </a>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
        <p className="text-caption text-muted-foreground">
          {handedStatusKey && handedStatusKey !== issue.status && !closed
            ? t(($) => $.pass.then, { id: issue.identifier, status: stepName(handedStatusKey) })
            : t(($) => $.pass.stays, { id: issue.identifier, status: stepName(issue.status) })}
        </p>
        {design.unapproved.length > 0 && (
          <p role="note" className="flex items-start gap-1.5 text-caption text-warning">
            <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{t(($) => $.pass.unapproved, { screens: design.unapproved.join(", ") })}</span>
          </p>
        )}
        {pass.isError && <Failure error={pass.error}>{t(($) => $.pass.failed)}</Failure>}
      </div>
      <DialogFooter>
        <FinishButton issue={issue} className="sm:mr-auto" disabled={pass.isPending} onDone={onClose} />
        <Button type="button" variant="outline" onClick={onClose}>
          {t(($) => $.cancel)}
        </Button>
        <Button type="submit" disabled={!target || loading || pass.isPending}>
          <Send aria-hidden />
          {target ? t(($) => $.pass.send, { studio: target.name }) : t(($) => $.pass.choose)}
        </Button>
      </DialogFooter>
    </form>
  );
}

function StudioMark({ studio }: { studio: PassStudio }) {
  const { categoryOf } = useIssueStatuses(useWorkspaceId());
  return (
    <span aria-hidden style={{ "--studio-color": studio.color ?? "var(--brand)" } as CSSProperties} className="flex text-(--studio-color)">
      <StepMark statusKey={studio.stepKey} category={categoryOf(studio.stepKey)} icon={studio.icon} className="size-4" />
    </span>
  );
}

const RESULT_TONE: Record<string, string> = { pass: "text-success", fail: "text-destructive" };

function Criteria({ criteria }: { criteria: readonly ContractCriterion[] }) {
  const { t } = useT("delivery");
  const said = (result: string | undefined) =>
    result === "pass" ? t(($) => $.pass.held) : result === "fail" ? t(($) => $.pass.not_held) : t(($) => $.pass.unverified);
  return (
    <Part label={t(($) => $.pass.criteria)}>
      {criteria.length === 0 ? (
        <p className="text-muted-foreground">{t(($) => $.pass.no_criteria)}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {criteria.map((c) => (
            <li key={c.number} className="flex min-w-0 items-start gap-2">
              <span className="shrink-0 font-medium tabular-nums">{c.number}</span>
              <span className="min-w-0 flex-1 break-words" dir="auto">
                {c.text}
              </span>
              <span className={`shrink-0 ${RESULT_TONE[c.result ?? ""] ?? "text-muted-foreground"}`}>{said(c.result)}</span>
            </li>
          ))}
        </ul>
      )}
    </Part>
  );
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 text-caption">
      <span className="font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** One entry per line. */
function Words({ label, value, disabled, onChange }: { label: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-caption">
      <span className="font-medium text-muted-foreground">{label}</span>
      <Textarea rows={2} className="max-h-32 text-label" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function Passed({ result, studios, onClose }: { result: PassResult; studios: readonly PassStudio[]; onClose: () => void }) {
  const { t } = useT("delivery");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const studio =
    studios.find((s) => s.workflowId === result.link.to_studio?.workflow_id)?.name ||
    result.link.to_studio?.name ||
    result.link.to_studio?.workflow_name ||
    "";
  return (
    <>
      <p role="status" className="text-label">
        {result.created ? t(($) => $.pass.done, { studio }) : t(($) => $.pass.done_before, { studio })}
      </p>
      <LinkedTask task={result.link.target} onOpen={onClose} />
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t(($) => $.close)}
        </Button>
        <Button
          autoFocus
          onClick={() => {
            onClose();
            push(paths.issueDetail(issueRouteRef(result.link.target)));
          }}
        >
          {t(($) => $.pass.open)}
        </Button>
      </DialogFooter>
    </>
  );
}
