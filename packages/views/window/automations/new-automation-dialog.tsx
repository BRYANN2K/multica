"use client";

/**
 * A new automation, described in words for an agent to prepare, or started
 * from a template. What the agent prepares stays off until a person accepts it.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { autopilotListOptions } from "@multica/core/autopilots/queries";
import { useCreateAutomationDraft } from "@multica/core/autopilots/watch";
import { isAgentRuntimeBound } from "@multica/core/agents";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectListOptions } from "@multica/core/projects/queries";
import { isImeComposing } from "@multica/core/utils";
import { agentListOptions } from "@multica/core/workspace/queries";
import { useActorName } from "@multica/core/workspace/hooks";
import { ArrowUp } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { AutopilotDialog } from "../../autopilots/components/autopilot-dialog";
import { AUTOPILOT_TEMPLATES, type AutopilotTemplate } from "../../autopilots/components/autopilot-templates";
import { AgentPicker, type AssigneeSelection } from "../../autopilots/components/pickers/agent-picker";
import { ActorAvatar } from "../../common/actor-avatar";
import { browserTimezone } from "../../common/timezone-select";
import { useT } from "../../i18n";
import { useSaveFailed } from "./words";

/** The server's own ceiling (`maxDraftWordsRunes`). */
const MAX_WORDS = 4000;

/** The templates about the project's own work, shown before the others. */
const FIRST: readonly AutopilotTemplate["id"][] = ["dependency_audit", "bug_triage", "documentation_check", "weekly_progress"];
const TEMPLATES = [
  ...FIRST.flatMap((id) => AUTOPILOT_TEMPLATES.filter((template) => template.id === id)),
  ...AUTOPILOT_TEMPLATES.filter((template) => !FIRST.includes(template.id)),
];

export function NewAutomationDialog({
  projectId,
  onClose,
  onCreated,
}: {
  projectId: string | null;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { t } = useT("automations");
  const { t: tAutopilots } = useT("autopilots");
  const wsId = useWorkspaceId();
  const { getActorName } = useActorName();
  const me = useAuthStore((s) => s.user?.id);
  const automations = useQuery(autopilotListOptions(wsId)).data;
  const agents = useQuery(agentListOptions(wsId)).data;
  const project = useQuery(projectListOptions(wsId)).data?.find((p) => p.id === projectId);
  const create = useCreateAutomationDraft();
  const failed = useSaveFailed();
  const [words, setWords] = useState("");
  const [picked, setPicked] = useState<AssigneeSelection | null>(null);
  const [all, setAll] = useState(false);
  const [form, setForm] = useState<AutopilotTemplate | "blank" | null>(null);

  // The agent of the person's last automation, then the project's own lead, then
  // the only agent there is. Otherwise nobody is guessed.
  const able = (agents ?? []).filter((a) => !a.archived_at && isAgentRuntimeBound(a));
  const last = (automations ?? [])
    .filter((a) => a.created_by_type === "member" && a.created_by_id === me && a.assignee_type === "agent")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((a) => able.find((agent) => agent.id === a.assignee_id))
    .find(Boolean);
  const lead = able.find((a) => a.id === project?.lead_agent_id);
  const usual = last ?? lead ?? (able.length === 1 ? able[0] : undefined);
  const agent: AssigneeSelection | null = picked ?? (usual ? { type: "agent", id: usual.id } : null);
  const ready = !!words.trim() && !!agent && !create.isPending;

  const send = () => {
    if (!ready || !agent) return;
    create
      .mutateAsync({
        words: words.trim(),
        assignee_type: agent.type,
        assignee_id: agent.id,
        project_id: projectId,
        timezone: browserTimezone(),
      })
      .then(({ id, started }) => {
        if (!started) toast.warning(t(($) => $.new.not_started));
        if (id) onCreated(id);
        onClose();
      }, failed);
  };

  if (form) {
    const template = form === "blank" ? null : form;
    return (
      <AutopilotDialog
        mode="create"
        open
        onOpenChange={(open) => !open && onClose()}
        initial={{
          project_id: projectId,
          ...(template
            ? { title: tAutopilots(($) => $.templates[template.id].title), description: template.prompt }
            : {}),
        }}
        initialSchedule={template?.schedule}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-3 p-5 sm:max-w-150" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t(($) => $.new.title)}</DialogTitle>
          <DialogDescription>
            {agent
              ? t(($) => $.new.lead, { name: getActorName(agent.type, agent.id) })
              : t(($) => $.new.lead_nobody)}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col rounded-card border border-input bg-background p-2 transition-colors focus-within:border-ring">
          <textarea
            autoFocus
            dir="auto"
            rows={2}
            maxLength={MAX_WORDS}
            value={words}
            disabled={create.isPending}
            aria-label={t(($) => $.new.words)}
            placeholder={t(($) => $.new.placeholder)}
            onChange={(event) => setWords(event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              send();
            }}
            className="max-h-60 min-h-12 w-full resize-none bg-transparent px-1.5 py-1 text-body outline-none field-sizing-content placeholder:text-muted-foreground"
          />
          <div className="flex items-center justify-between">
            <AgentPicker
              assignee={agent}
              onChange={setPicked}
              triggerRender={<Button size="sm" variant="secondary" disabled={create.isPending} />}
              trigger={
                agent ? (
                  <>
                    <ActorAvatar actorType={agent.type} actorId={agent.id} size="xs" profileLink={false} />
                    <span className="truncate">{getActorName(agent.type, agent.id)}</span>
                  </>
                ) : undefined
              }
            />
            {/* eslint-disable-next-line no-restricted-syntax -- the composer send button */}
            <Button size="icon-sm" className="rounded-full" aria-label={t(($) => $.new.send)} disabled={!ready} onClick={send}>
              {create.isPending ? <Spinner aria-hidden className="size-3.5" /> : <ArrowUp aria-hidden />}
            </Button>
          </div>
        </div>
        <div className="flex items-center">
          <h3 className="text-caption text-muted-foreground">{t(($) => $.new.templates)}</h3>
          {!all && TEMPLATES.length > FIRST.length && (
            <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setAll(true)}>
              {t(($) => $.new.all_templates)}
            </Button>
          )}
          <Button size="xs" variant="ghost" className={cn(all && "ml-auto")} onClick={() => setForm("blank")}>
            {t(($) => $.new.by_hand)}
          </Button>
        </div>
        <ul aria-label={t(($) => $.new.templates)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(all ? TEMPLATES : TEMPLATES.slice(0, FIRST.length)).map((template) => {
            const Icon = template.icon;
            return (
              <li key={template.id} className="flex min-w-0">
                <button
                  type="button"
                  onClick={() => setForm(template)}
                  className="flex w-full min-w-0 flex-col gap-1 rounded-card border bg-surface px-4 py-3 text-left outline-none transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
                >
                  <span className="flex items-center gap-2 text-label font-semibold">
                    <Icon aria-hidden className="size-4 shrink-0 text-brand" />
                    <span className="truncate">{tAutopilots(($) => $.templates[template.id].title)}</span>
                  </span>
                  <span className="line-clamp-2 text-caption text-muted-foreground">
                    {tAutopilots(($) => $.templates[template.id].summary)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
