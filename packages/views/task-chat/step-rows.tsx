"use client";

/** The cuts of the thread: a finished step on one line, and the title of the current one. */
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { isBuiltInIssueStatus } from "@multica/core/issue-statuses";
import { STATUS_CONFIG } from "@multica/core/issues/config";
import type { NamedSteps } from "@multica/core/factory/step-name";
import { paletteColor } from "@multica/core/appearance";
import { useWorkspaceId } from "@multica/core/hooks";
import type { IssueVerdict } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Check, CircleHelp, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useDurationText } from "../chat/components/run-view/run-text";
import { ActorAvatar } from "../common/actor-avatar";
import { useStepLabel } from "../issues/utils/step-label";
import { useT } from "../i18n";
import type { TaskStep } from "./thread-model";

/** How a step is named and coloured, from the workspace's own statuses. */
export function useStepLook(workflow: NamedSteps) {
  const wsId = useWorkspaceId();
  const label = useStepLabel(wsId, workflow);
  const { categoryOf, colorOf } = useIssueStatuses(wsId);
  return (statusKey: string) => {
    const custom = isBuiltInIssueStatus(statusKey) ? undefined : paletteColor(colorOf(statusKey) ?? undefined);
    return {
      name: label(statusKey),
      className: custom ? undefined : STATUS_CONFIG[categoryOf(statusKey)]?.iconColor,
      style: custom ? { color: custom } : undefined,
    };
  };
}

export function useHolderName(userId: string | undefined) {
  const { t } = useT("taskchat");
  const { getActorName } = useActorName();
  return (holder: TaskStep["owner"]) =>
    !holder ? null : holder.type === "member" && holder.id === userId ? t(($) => $.step.you) : getActorName(holder.type, holder.id);
}

const LINE =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-caption text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";

export function StepLine({
  step,
  workflow,
  open,
  userId,
  selected,
  onClick,
}: {
  step: TaskStep;
  workflow: NamedSteps;
  open: boolean;
  userId: string | undefined;
  selected: boolean;
  onClick: () => void;
}) {
  const { t } = useT("taskchat");
  const look = useStepLook(workflow);
  const holder = useHolderName(userId);
  const duration = useDurationText();
  const name = look(step.statusKey).name;
  const who = holder(step.owner);
  const spent = step.durationMs === null ? null : duration(step.durationMs);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={[
        who ? t(($) => $.step.label_who, { step: name, name: who }) : t(($) => $.step.label, { step: name }),
        spent,
      ].filter(Boolean).join(", ")}
      data-step-id={step.id}
      data-selected={selected || undefined}
      className={cn(LINE, (open || selected) && "text-foreground", selected && "bg-muted")}
      onClick={onClick}
    >
      {step.owner && step.owner.type !== "member"
        ? <ActorAvatar actorType={step.owner.type} actorId={step.owner.id} size="xs" profileLink={false} />
        : <Check aria-hidden className="size-3.5 shrink-0 text-success" />}
      <span className="min-w-0 truncate">{who ? `${name}, ${who}` : name}</span>
      {spent && <span className="ml-auto shrink-0 tabular-nums">{spent}</span>}
    </button>
  );
}

export function StepTitle({ step, workflow, selected, onClick }: { step: TaskStep; workflow: NamedSteps; selected: boolean; onClick: () => void }) {
  const look = useStepLook(workflow)(step.statusKey);
  return (
    <h3 className={cn("flex min-w-0 items-center gap-2 text-caption font-semibold", look.className)} style={look.style}>
      <button
        type="button"
        aria-current="step"
        data-step-id={step.id}
        data-selected={selected || undefined}
        className="min-w-0 cursor-pointer truncate rounded-xs focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        onClick={onClick}
      >
        {look.name}
      </button>
      <span aria-hidden className="h-px min-w-6 flex-1 bg-current opacity-30" />
    </h3>
  );
}

const VERDICT = {
  pass: { icon: Check, tone: "text-success" },
  fail: { icon: X, tone: "text-destructive" },
  unknown: { icon: CircleHelp, tone: "text-muted-foreground" },
} as const;

export function VerdictRow({ authorType, authorId, verdicts }: { authorType: string; authorId: string; verdicts: IssueVerdict[] }) {
  const { t } = useT("taskchat");
  const { getActorName } = useActorName();
  const title = t(($) => $.verdict.title, { name: getActorName(authorType, authorId) });
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <ActorAvatar actorType={authorType} actorId={authorId} size="sm" />
        <span className="min-w-0 truncate text-label font-semibold">{title}</span>
      </div>
      <ul className="flex flex-col gap-1">
        {verdicts.map((verdict) => {
          const result = verdict.result === "running" ? "unknown" : verdict.result;
          const { icon: Icon, tone } = VERDICT[result] ?? VERDICT.unknown;
          return (
            <li key={verdict.id} className="flex min-w-0 items-start gap-2 text-caption">
              <Icon aria-hidden className={cn("mt-px size-3.5 shrink-0", tone)} />
              <span className="min-w-0 flex-1 break-words">
                {verdict.criterion}
                {verdict.note && <span className="block text-muted-foreground">{verdict.note}</span>}
              </span>
              <span className={cn("shrink-0", tone)}>{t(($) => $.verdict[result])}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
