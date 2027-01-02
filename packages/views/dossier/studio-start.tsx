"use client";

/**
 * The start of a task in a studio: say it in your own words, or begin from one
 * of the workflow's starting points. One message makes one task, laid out and
 * handed to its first step. What was typed stays until the task exists.
 */

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { uploadedAttachments } from "@multica/core/drafts";
import { emptyStartDraft, useStartDraftStore } from "@multica/core/dossier/start-store";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { useCreateIssue } from "@multica/core/issues/mutations";
import { useIsGuest } from "@multica/core/permissions";
import { projectListOptions } from "@multica/core/projects/queries";
import { contentReferencesAttachment, type FactoryWorkflow, type Issue, type Project } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ChevronLeft, CircleDot, Lock } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { StartingGlyph } from "../factory/starting-glyph";
import { useT } from "../i18n";
import { useStepLabel } from "../issues/utils/step-label";
import { StartModelChip } from "../model-setting";
import { ViewEmpty, ViewFailed, ViewLoading } from "../window/task-view/shell";
import { StartCards, StartFields } from "./start-cards";
import { StartComposer, type StartComposerRef } from "./start-composer";
import { beginsOn, firstStep, projectsOf, startingPoint, useFirstAgent, useFirstHandler } from "./use-studio";

export interface StudioStartProps {
  /** The studio's workflow. */
  workflowId: string;
  /** The project on screen; without one the person picks it. */
  projectId?: string | null;
  /** A starting point already picked, by its key. */
  startKey?: string | null;
  /** The task exists: open it. */
  onCreated: (issue: Issue) => void;
  className?: string;
}

export function StudioStart(props: StudioStartProps) {
  const { t } = useT("dossier");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery(projectListOptions(wsId));
  const list = (workflows.data ?? []) as FactoryWorkflow[];
  const workflow = list.find((w) => w.id === props.workflowId);
  if (guest) return <ViewEmpty icon={Lock} title={t(($) => $.start.guest)} />;
  if (workflows.isPending || projects.isPending) return <ViewLoading />;
  if (!workflow || !projects.data) {
    return (
      <ViewFailed
        onRetry={() => {
          void workflows.refetch();
          void projects.refetch();
        }}
      />
    );
  }
  return <Start key={workflow.id} {...props} workflow={workflow} projects={projectsOf(list, projects.data, workflow.id)} />;
}

const BLANK = emptyStartDraft();

function Start({ workflow, projects, projectId, startKey, onCreated, className }: StudioStartProps & { workflow: FactoryWorkflow; projects: Project[] }) {
  const { t } = useT("dossier");
  const wsId = useWorkspaceId();
  const stepName = useStepLabel(wsId, workflow);
  const statuses = useIssueStatuses(wsId);
  const { isParked } = statuses;
  const { getActorName } = useActorName();
  const draft = useStartDraftStore((s) => s.drafts[workflow.id]) ?? BLANK;
  const edit = useStartDraftStore((s) => s.edit);
  const create = useCreateIssue();
  const composer = useRef<StartComposerRef>(null);
  // State is a render late: a second press in the same tick must find this.
  const sending = useRef(false);
  const [missing, setMissing] = useState<string[]>([]);
  // Picked beforehand, until the person picks again.
  const [asked, setAsked] = useState(startKey ?? null);

  const points = workflow.starting_points ?? [];
  const point = startingPoint(workflow, asked ?? draft.startKey);
  const handler = useFirstHandler(workflow, point);
  const reader = useFirstAgent(workflow, point);
  const project =
    projects.find((p) => p.id === (draft.projectId ?? projectId)) ?? (projects.length === 1 ? projects[0] : undefined);
  const pick = (key: string | null) => {
    setAsked(null);
    setMissing([]);
    edit(workflow.id, { startKey: key, skipped: [] });
  };
  const write = (patch: Parameters<typeof edit>[1]) => edit(workflow.id, asked ? { startKey: asked, ...patch } : patch);

  const first = beginsOn(workflow, point, statuses)?.status_key;
  // Whoever is chosen takes the first step; else the first agent its own.
  const worker = draft.assignee ?? reader;
  const worksOn = (draft.assignee ? first : reader?.stepKey) ?? "";
  // One chosen for another step, on another lane, is not this one's.
  const model = draft.model?.stepKey === worksOn ? draft.model : undefined;

  const send = async (text: string) => {
    if (sending.current) return;
    const fields = point?.fields ?? [];
    const answers = Object.fromEntries(
      fields.flatMap((f) => (draft.answers[f.key]?.trim() ? [[f.key, draft.answers[f.key]!.trim()]] : [])),
    );
    // What is asked first is what the message box was used for, unless it has its answer.
    const asksFirst = fields.find((f) => f.required);
    const answered = !!asksFirst && !answers[asksFirst.key] && !!text.trim();
    if (answered) answers[asksFirst.key] = text.trim();
    const message = answered ? "" : text.trim();
    const empty = fields.filter((f) => f.required && !answers[f.key]).map((f) => f.key);
    setMissing(empty);
    if (empty.length > 0) return void toast.error(t(($) => $.start.field_missing));
    if (!project) return void toast.error(t(($) => $.start.no_project));
    const areas = point?.audit?.areas ?? [];
    const looked = areas.filter((a) => !draft.skipped.includes(a.key));
    if (areas.length > 0 && looked.length === 0) return void toast.error(t(($) => $.start.no_area));
    // What an audit looks at says enough: it needs no message.
    const words = message || (point && looked.length > 0 ? `${point.name}: ${looked.map((a) => a.name).join(", ")}` : "");
    if (!words && Object.keys(answers).length === 0) return void toast.error(t(($) => $.start.nothing));

    sending.current = true;
    const { requestKey } = draft;
    const chosen = model ? { model_settings: { [model.stepKey]: model.setting } } : undefined;
    useStartDraftStore.getState().send(workflow.id);
    try {
      const attached = uploadedAttachments(draft.attachments).filter((a) => contentReferencesAttachment(text, a));
      const issue = await create.mutateAsync({
        title: "",
        auto_title: true,
        allow_duplicate: true,
        description: [words, draft.links.map((url) => `- ${url}`).join("\n")].filter(Boolean).join("\n\n"),
        project_id: project.id,
        workflow_id: workflow.id,
        request_key: requestKey,
        ...(attached.length > 0 ? { attachment_ids: attached.map((a) => a.id) } : {}),
        ...(draft.assignee ? { assignee_type: draft.assignee.type, assignee_id: draft.assignee.id } : {}),
        // A server that knows no starting points is told the step itself.
        ...(point
          ? { start: { key: point.key, answers, ...(areas.length > 0 ? { areas: looked.map((a) => a.key) } : {}), ...chosen } }
          : { status: firstStep(workflow, undefined, isParked)?.status_key, ...(chosen ? { start: { key: "", ...chosen } } : {}) }),
      });
      useStartDraftStore.getState().finish(workflow.id, requestKey);
      onCreated(issue);
    } catch (error) {
      toast.error(t(($) => $.start.failed), { description: clientErrorMessage(error) });
    } finally {
      sending.current = false;
    }
  };

  const who = draft.assignee ?? reader ?? handler;
  const name = who ? getActorName(who.type, who.id) : workflow.name;
  const heading = (
    <span className="flex min-w-0 items-center gap-2 text-body font-semibold">
      {who ? <ActorAvatar actorType={who.type} actorId={who.id} size="sm" /> : <CircleDot aria-hidden className="size-4 shrink-0 text-brand" />}
      <span dir="auto" className="truncate">{name}</span>
    </span>
  );
  const alone = points.length === 0;
  const starting = useMemo(() => ({ pending: create.isPending, project }), [create.isPending, project]);

  return (
    <div className={cn("@container/start flex h-full min-h-0 min-w-0 flex-1", className)}>
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col-reverse @3xl/start:flex-row", alone && "justify-center")}>
        <section
          aria-label={t(($) => $.start.message)}
          className={cn(
            "flex min-h-0 min-w-0 shrink-0 flex-col @3xl/start:shrink",
            alone ? "w-full max-w-(--content-max-width,47.5rem)" : "border-t @3xl/start:w-103 @3xl/start:shrink-0 @3xl/start:border-t-0 @3xl/start:border-r",
          )}
        >
          <header className="hidden h-10 shrink-0 items-center gap-2 border-b px-4 @3xl/start:flex">{heading}</header>
          <div className="hidden min-h-0 flex-1 flex-col justify-end gap-2 overflow-y-auto px-4 pb-4 @3xl/start:flex">
            {heading}
            <p className="text-body">{t(($) => (alone ? $.start.greeting_plain : $.start.greeting))}</p>
            <p className="text-body text-muted-foreground">{t(($) => $.start.greeting_hint)}</p>
          </div>
          <StartComposer
            ref={composer}
            workflowId={workflow.id}
            draft={draft}
            onEdit={write}
            projects={projects}
            project={starting.project}
            by={handler ? getActorName(handler.type, handler.id) : first ? stepName(first) : null}
            control={
              <StartModelChip
                workflow={workflow}
                stepKey={worksOn}
                laneKey={point?.lane_key ?? workflow.default_lane_key ?? workflow.lanes?.[0]?.key}
                who={worker}
                value={model?.setting}
                onChange={(setting) => write({ model: setting && { stepKey: worksOn, setting } })}
              />
            }
            sending={starting.pending}
            onSend={(text) => void send(text)}
          />
        </section>
        {!alone && (
          <section aria-label={t(($) => $.start.title)} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5.5 pt-5 pb-10">
            {point ? (
              <div className="flex min-w-0 flex-col gap-4">
                <div className="flex min-w-0 flex-col items-start gap-2">
                  <Button variant="ghost" size="xs" className="-ml-2 text-muted-foreground" onClick={() => pick(null)}>
                    <ChevronLeft aria-hidden />
                    {t(($) => $.start.other)}
                  </Button>
                  <h2 className="flex min-w-0 items-center gap-2 text-title font-semibold">
                    <StartingGlyph point={{ icon: point.icon }} className="size-4.5" />
                    <span dir="auto" className="min-w-0 break-words">{point.name}</span>
                  </h2>
                  {point.help && <p dir="auto" className="text-label text-muted-foreground">{point.help}</p>}
                </div>
                <StartFields
                  point={point}
                  answers={draft.answers}
                  missing={missing}
                  onAnswer={(key, value) => {
                    write({ answers: { ...draft.answers, [key]: value } });
                    if (value.trim()) setMissing((was) => was.filter((k) => k !== key));
                  }}
                  skipped={draft.skipped}
                  onSkipped={(skipped) => write({ skipped })}
                />
                <div className="flex items-center gap-3">
                  <Button disabled={create.isPending} onClick={() => composer.current?.send()}>
                    {create.isPending && <Spinner className="size-3.5" />}
                    {t(($) => $.start.begin)}
                  </Button>
                  <p className="text-caption text-muted-foreground">{t(($) => $.start.begin_hint)}</p>
                </div>
              </div>
            ) : (
              <>
                <h2 className="text-title font-semibold">{t(($) => $.start.title)}</h2>
                <p className="mt-0.5 mb-4 text-label text-muted-foreground">{t(($) => $.start.lead)}</p>
                <StartCards points={points} picked={null} onPick={pick} />
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
