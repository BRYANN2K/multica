"use client";

/** A new factory: described to an agent, written line by line, from a model, a copy, or blank. */

import { useState } from "react";
import { toast } from "sonner";
import { useAuthStore } from "@multica/core/auth";
import { useChatStore } from "@multica/core/chat";
import { factoryDraftKey, useFactoryUiStore } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueWorkflows } from "@multica/core/issue-workflows";
import type { FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { ChatModelButton } from "../chat/components/chat-model-button";
import { useStartChatWithDraft } from "../chat/use-start-chat-with-draft";
import { useT } from "../i18n";
import { canAssignAgent } from "../issues/components/pickers/assignee-picker";
import { WORKFLOW_TEMPLATES, type WorkflowTemplateId } from "../workflows/templates";
import { emptyDraft, type Draft } from "./draft";
import { copyDraft, templateDraft } from "./seeds";
import { FactorySelect } from "./select";
import { ASIDE_KEYS } from "./model";
import { StepGlyph } from "./step-glyph";
import { draftFromText } from "./text";
import { useFactoryNames } from "./use-factory";

const CARD = "space-y-2 rounded-xl border border-surface-border bg-card p-4";

export function useTemplateDraft() {
  const { t } = useT("issues");
  const names = useFactoryNames();
  return (id: WorkflowTemplateId) =>
    templateDraft(
      id,
      {
        name: t(($) => $.workflows.templates[id].name),
        summary: t(($) => $.workflows.templates[id].summary),
        statusName: (key) => t(($) => ($.workflows.templates[id].statuses as Record<string, string>)[key] ?? key),
      },
      names.catalog.activeStatuses,
    );
}

export function CreateFactory({ onStart, onCancel }: { onStart: (seed: Draft | null) => void; onCancel?: () => void }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const names = useFactoryNames();
  const { workflows } = useIssueWorkflows(wsId);
  const startChat = useStartChatWithDraft();
  const fromTemplate = useTemplateDraft();
  const resume = useFactoryUiStore((s) => s.drafts[factoryDraftKey(wsId, "new")]);
  const [described, setDescribed] = useState("");
  const [written, setWritten] = useState("");
  // The agent the chat will open with, chosen as `useStartChatWithDraft` does.
  const userId = useAuthStore((s) => s.user?.id);
  const selected = useChatStore((s) => s.selectedAgentId);
  const role = names.members.find((m) => m.user_id === userId)?.role;
  const available = names.agents.filter((a) => !a.archived_at && canAssignAgent(a, userId, role));
  const agent = available.find((a) => a.id === selected) ?? available[0];

  const write = () => {
    const words = (value: string) => value.split(",").map((w) => w.trim()).filter(Boolean);
    const result = draftFromText(written, t(($) => $.create.untitled), {
      nobody: words(t(($) => $.create.word_nobody)),
      me: words(t(($) => $.create.word_me)),
      lead: words(t(($) => $.create.word_lead)),
      author: userId ?? null,
      actors: [
        ...names.agents.filter((a) => !a.archived_at).map((a) => ({ type: "agent" as const, id: a.id, name: a.name })),
        ...names.squads.filter((s) => !s.archived_at).map((s) => ({ type: "squad" as const, id: s.id, name: s.name })),
        ...names.members.map((m) => ({ type: "member" as const, id: m.user_id, name: m.name })),
      ],
      statuses: names.catalog.activeStatuses.map((s) => ({ key: s.key, name: s.name, label: names.labelOf(s.key) })),
    });
    if (result.unknown.length) toast.warning(t(($) => $.create.unknown, { names: result.unknown.join(", "), count: result.unknown.length }));
    if (result.cut.length) toast.warning(t(($) => $.create.cut, { names: result.cut.join(", ") }));
    if (result.dropped) toast.warning(t(($) => $.create.dropped, { count: result.dropped }));
    onStart(result.draft);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-5 px-5 py-8">
        <div className="flex items-center gap-3">
          <h2 className="min-w-0 flex-1 text-title-lg font-semibold tracking-tight">{t(($) => $.create.title)}</h2>
          {onCancel && <Button variant="ghost" size="sm" onClick={onCancel}>{t(($) => $.create.cancel)}</Button>}
        </div>

        {resume && (
          <Button variant="outline" className="max-w-full" onClick={() => onStart(null)}>
            <span className="truncate">{t(($) => $.create.resume, { name: resume.draft.name || t(($) => $.create.untitled) })}</span>
          </Button>
        )}

        {startChat && agent && (
          <form
            className={CARD}
            onSubmit={(e) => {
              e.preventDefault();
              if (described.trim()) startChat(`${t(($) => $.create.describe_prompt)}${described.trim()}`);
            }}
          >
            <h3 className="text-body font-semibold">{t(($) => $.create.describe)}</h3>
            <Textarea rows={2} value={described} onChange={(e) => setDescribed(e.target.value)} aria-label={t(($) => $.create.describe)} placeholder={t(($) => $.create.describe_placeholder)} />
            <div className="flex flex-wrap items-center gap-2">
              {available.length > 1 && (
                <FactorySelect
                  label={t(($) => $.create.describe_agent)}
                  value={agent.id}
                  onChange={(id) => useChatStore.getState().setSelectedAgentId(id)}
                  options={available.map((a) => ({ value: a.id, label: a.name }))}
                  className="max-w-48"
                />
              )}
              {/* The model belongs to the agent; its panel says so. */}
              <div className="@container flex w-96 max-w-full">
                <ChatModelButton agent={agent} />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-caption text-muted-foreground">{t(($) => $.create.describe_hint, { name: agent.name })}</span>
              <Button type="submit" size="sm" disabled={!described.trim()}>{t(($) => $.create.send)}</Button>
            </div>
          </form>
        )}

        <div className={CARD}>
          <h3 className="text-body font-semibold">{t(($) => $.create.write)}</h3>
          <Textarea rows={7} value={written} onChange={(e) => setWritten(e.target.value)} aria-label={t(($) => $.create.write)} placeholder={t(($) => $.create.write_placeholder)} className="font-mono" />
          <div className="flex items-center justify-between gap-3">
            <span className="text-caption text-muted-foreground">{t(($) => $.create.write_hint)}</span>
            <Button size="sm" variant="outline" disabled={!written.trim()} onClick={write}>{t(($) => $.create.write_create)}</Button>
          </div>
        </div>

        <div className={CARD}>
          <h3 className="text-body font-semibold">{t(($) => $.create.templates)}</h3>
          <ul className="divide-y divide-surface-border">
            {WORKFLOW_TEMPLATES.map((template) => {
              const draft = fromTemplate(template.id);
              return (
                <li key={template.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-1 last:pb-0">
                  <span className="w-52 min-w-0">
                    <span className="block text-body font-medium">{draft.name}</span>
                    <span className="block text-caption text-muted-foreground">{draft.description}</span>
                  </span>
                  <span aria-hidden className="flex min-w-0 flex-1 flex-wrap items-center">
                    {draft.steps
                      .filter((step) => !(ASIDE_KEYS as readonly string[]).includes(step.status_key))
                      .map((step, i) => (
                        <span key={step.status_key} className="flex items-center">
                          {i > 0 && <span className="h-px w-2 bg-surface-border" />}
                          <StepGlyph
                            statusKey={step.status_key}
                            size="sm"
                            status={step.new_status ? { name: step.new_status.name, category: step.new_status.category ?? "started", color: step.new_status.color ?? null, icon: null, missing: false } : names.statusOf(step.status_key)}
                          />
                        </span>
                      ))}
                  </span>
                  <Button size="sm" variant="outline" aria-label={`${t(($) => $.create.choose)} ${draft.name}`} onClick={() => onStart(draft)}>
                    {t(($) => $.create.choose)}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => onStart(emptyDraft())}>{t(($) => $.create.blank)}</Button>
          {workflows.length > 0 && (
            <FactorySelect
              label={t(($) => $.create.copy)}
              value=""
              onChange={(value) => {
                const source = workflows.find((w) => w.id === value) as FactoryWorkflow | undefined;
                if (source) onStart(copyDraft(source, t(($) => $.create.copy_named, { name: source.name })));
              }}
              options={[{ value: "", label: t(($) => $.create.copy) }, ...workflows.map((w) => ({ value: w.id, label: w.name }))]}
              className="max-w-64 data-[size=sm]:h-8"
            />
          )}
        </div>
      </div>
    </div>
  );
}
