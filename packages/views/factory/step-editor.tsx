"use client";

/** Everything one step says, edited: who, what, where next, and its place on the map. */

import { useState } from "react";
import { isStepView, STEP_VIEWS } from "@multica/core/factory/step-view";
import { statusAcceptsHandoff, workflowNextStatus } from "@multica/core/issue-workflows";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import type { IssueWorkflow, IssueWorkflowStep } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Input } from "@multica/ui/components/ui/input";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { ArrowLeft, ArrowRight, Trash2 } from "@multica/ui/icons";
import { ColorPicker, COLOR_PICKER_PRESETS } from "../common/color-picker";
import { useT } from "../i18n";
import { BriefPreviewDialog, HandoffFields, savedHandoff } from "../workflows/handoff-form";
import {
  addZone,
  FIXED_TAIL,
  isNewKey,
  patchStep,
  pathOf,
  replaceStatus,
  setStepZone,
  toggleStepLane,
  type Draft,
  type DraftStep,
} from "./draft";
import { StepIconFold } from "./icon-picker";
import type { FactoryStepModel, StatusInfo } from "./model";
import { FactorySelect } from "./select";
import { StepGlyph } from "./step-glyph";

/** The server's limits. */
const MAX_STEP_REPLIES = 6;
const MAX_STEP_REPLY_LENGTH = 80;

const RETURN_LIMITS = [1, 2, 3, 5, 10];

export function Section({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-caption font-semibold">{label}</h3>
      {children}
      {note && <p className="text-caption leading-5 text-muted-foreground">{note}</p>}
    </section>
  );
}

export interface StepEditorProps {
  draft: Draft;
  step: DraftStep;
  model: FactoryStepModel;
  /** The step's status, without the name and icon the step has of its own. */
  status: StatusInfo;
  edit: (next: (now: Draft) => Draft, tag?: string) => void;
  canEdit: boolean;
  /** The saved workflow, which the brief preview renders against. */
  workflowId: string | null;
  workflows: readonly IssueWorkflow[];
  /** Statuses this step could be switched to. */
  others: readonly string[];
  nameOf: (key: string) => string;
  taskCount: number;
  onReplaced: (key: string) => void;
  onDelete: () => void;
  onNudge: (by: -1 | 1) => void;
}

export function StepEditor({ draft, step, model, status, edit, canEdit, workflowId, workflows, others, nameOf, taskCount, onReplaced, onDelete, onNudge }: StepEditorProps) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const catalog = useIssueStatuses(wsId);
  const [preview, setPreview] = useState(false);
  const key = step.status_key;
  const created = !!step.new_status;
  const handoffStep = created || statusAcceptsHandoff(key, catalog);
  const path = pathOf(draft);
  const place = path.findIndex((s) => s.status_key === key);
  const middle = place > 0;
  const fixed = key === "todo" || (FIXED_TAIL as readonly string[]).includes(key) || key === "backlog";
  const runs = step.handler.type === "agent" || step.handler.type === "squad";
  // References, next and back can only name statuses that exist already.
  const listed = { steps: draft.steps.filter((s) => !isNewKey(s.status_key)) };
  const following = workflowNextStatus(
    { steps: draft.steps.map((s) => ({ ...s, next_status_key: undefined, route_by_instructions: false })) },
    key,
    (k) => (isNewKey(k) ? "started" : catalog.categoryOf(k)),
  );
  const change = (patch: Partial<DraftStep>, tag?: string) => edit((now) => patchStep(now, key, patch), tag);
  const look = created ? step.new_status! : (draft.status_edits?.[key] ?? {});
  const setLook = (patch: { icon?: string; color?: string }) =>
    edit((now) =>
      created
        ? patchStep(now, key, { new_status: { ...step.new_status!, ...patch } })
        : { ...now, status_edits: { ...now.status_edits, [key]: { ...now.status_edits?.[key], ...patch } } },
    );
  const color = look.color || status.color || COLOR_PICKER_PRESETS[6]!;
  const childOptions = workflows.filter((w) => w.id !== workflowId);
  const brief = savedHandoff(step as IssueWorkflowStep);

  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-1 pb-6">
      {(created || (!fixed && others.length > 0)) && (
        <Section label={created ? t(($) => $.editor.name) : t(($) => $.editor.status)}>
          {created ? (
            <Input
              value={step.new_status!.name}
              maxLength={64}
              disabled={!canEdit}
              aria-label={t(($) => $.editor.name)}
              onChange={(e) => change({ new_status: { ...step.new_status!, name: e.target.value } }, `name:${key}`)}
              className="h-8"
            />
          ) : (
            <FactorySelect
              className="w-full"
              label={t(($) => $.editor.status)}
              value={key}
              disabled={!canEdit}
              options={[{ value: key, label: status.name }, ...others.map((other) => ({ value: other, label: nameOf(other) }))]}
              onChange={(next) => {
                edit((now) => replaceStatus(now, key, next));
                onReplaced(next);
              }}
            />
          )}
        </Section>
      )}

      {/* A status made for this factory is named above. */}
      {!created && (
        <Section label={t(($) => $.editor.own_name)} note={t(($) => $.editor.own_name_note)}>
          <Input
            value={step.name ?? ""}
            maxLength={64}
            disabled={!canEdit}
            aria-label={t(($) => $.editor.own_name)}
            placeholder={status.name}
            onChange={(e) => change({ name: e.target.value }, `own-name:${key}`)}
            className="h-8"
          />
          {canEdit && (
            <StepIconFold
              key={`own-${key}`}
              current={<StepGlyph statusKey={key} status={{ ...status, icon: step.icon || status.icon }} />}
              beside={
                step.icon ? (
                  <Button variant="ghost" size="xs" onClick={() => change({ icon: "" })}>
                    {t(($) => $.editor.own_icon_reset)}
                  </Button>
                ) : undefined
              }
              value={step.icon ?? ""}
              color={color}
              onPick={(icon) => change({ icon })}
            />
          )}
        </Section>
      )}

      {handoffStep ? (
        <>
          <HandoffFields
            step={step as IssueWorkflowStep}
            workflow={listed}
            canEdit={canEdit}
            onPatch={(patch) => change(patch as Partial<DraftStep>, "instructions" in patch ? `instructions:${key}` : undefined)}
            onPreview={workflowId && !created && !draft.steps.some((s) => s.new_status) ? () => setPreview(true) : undefined}
            previewNote={workflowId && draft.steps.some((s) => s.new_status) ? issues(($) => $.workflows.editor.preview_needs_save) : undefined}
            defaultNextLabel={following ? nameOf(following) : ""}
          />
          {workflowId && runs && (
            <BriefPreviewDialog open={preview} onOpenChange={setPreview} workflowId={workflowId} step={brief} draftSteps={listed.steps.map((s) => savedHandoff(s as IssueWorkflowStep))} />
          )}

          <Section label={t(($) => $.editor.gate)} note={step.gate === "checks" ? t(($) => $.editor.gate_note) : undefined}>
            <FactorySelect
              className="w-full"
              label={t(($) => $.editor.gate)}
              disabled={!canEdit}
              value={step.gate ?? "none"}
              onChange={(value) => change({ gate: value as "none" | "checks" })}
              options={[{ value: "none", label: t(($) => $.editor.gate_none) }, { value: "checks", label: t(($) => $.editor.gate_checks) }]}
            />
          </Section>

          {(step.gate === "checks" && !(runs && !step.route_by_instructions)) && (
            <Section label={t(($) => $.editor.back)}>
              <FactorySelect
                className="w-full"
                label={t(($) => $.editor.back)}
                disabled={!canEdit}
                value={step.back_status_key ?? ""}
                onChange={(value) => change({ back_status_key: value || undefined })}
                options={[
                  { value: "", label: t(($) => $.editor.back_none) },
                  ...listed.steps.filter((s) => s.status_key !== key).map((s) => ({ value: s.status_key, label: nameOf(s.status_key) })),
                ]}
              />
            </Section>
          )}

          <Section label={t(($) => $.editor.returns)}>
            <FactorySelect
              className="w-full"
              label={t(($) => $.editor.returns)}
              disabled={!canEdit}
              value={String(step.max_returns ?? 0)}
              onChange={(value) => change({ max_returns: Number(value) })}
              options={[
                { value: "0", label: t(($) => $.editor.returns_none) },
                ...[...new Set([...RETURN_LIMITS, ...(step.max_returns ? [step.max_returns] : [])])]
                  .sort((a, b) => a - b)
                  .map((n) => ({ value: String(n), label: t(($) => $.editor.returns_value, { count: n }) })),
              ]}
            />
            {!!step.max_returns && <p className="text-caption text-muted-foreground">{t(($) => $.editor.returns_hint)}</p>}
          </Section>

          {childOptions.length > 0 && (
            <Section label={t(($) => $.editor.child)}>
              <FactorySelect
                className="w-full"
                label={t(($) => $.editor.child)}
                disabled={!canEdit}
                value={step.child_workflow_id ?? ""}
                onChange={(value) => change({ child_workflow_id: value })}
                options={[{ value: "", label: t(($) => $.editor.child_none) }, ...childOptions.map((w) => ({ value: w.id, label: w.name }))]}
              />
            </Section>
          )}
        </>
      ) : null}

      <Section label={t(($) => $.editor.view)} note={step.view ? undefined : t(($) => $.editor.view_default_note)}>
        <FactorySelect
          className="w-full"
          label={t(($) => $.editor.view)}
          disabled={!canEdit}
          value={step.view ?? ""}
          onChange={(value) => change({ view: value })}
          options={[
            { value: "", label: t(($) => $.editor.view_default) },
            ...STEP_VIEWS.map((kind) => ({ value: kind as string, label: t(($) => $.view.kind[kind]) })),
            // A newer server's kind stays chosen until another is picked.
            ...(step.view && !isStepView(step.view) ? [{ value: step.view, label: t(($) => $.editor.view_unknown, { kind: step.view }) }] : []),
          ]}
        />
      </Section>

      {middle && !fixed && (
        <Section label={t(($) => $.editor.optional)} note={step.optional && step.handler.type === "member" ? t(($) => $.editor.optional_person) : undefined}>
          <label className="flex items-center gap-2 py-0.5 text-body">
            <Checkbox
              checked={!!step.optional}
              disabled={!canEdit}
              // The condition goes with it: a step every task takes has none.
              onCheckedChange={(on) => change(on ? { optional: true } : { optional: false, condition: "" })}
            />
            <span className="min-w-0">{t(($) => $.editor.optional_on)}</span>
          </label>
          {step.optional && (
            <Input
              value={step.condition ?? ""}
              maxLength={120}
              disabled={!canEdit}
              aria-label={t(($) => $.editor.condition)}
              placeholder={t(($) => $.editor.condition)}
              onChange={(e) => change({ condition: e.target.value }, `condition:${key}`)}
              className="h-8"
            />
          )}
        </Section>
      )}

      {handoffStep && (
        <Section label={t(($) => $.editor.replies)} note={t(($) => $.editor.replies_note)}>
          <Textarea
            value={(step.replies ?? []).join("\n")}
            rows={3}
            disabled={!canEdit}
            aria-label={t(($) => $.editor.replies)}
            onChange={(e) => change({ replies: e.target.value.split("\n").slice(0, MAX_STEP_REPLIES).map((line) => line.slice(0, MAX_STEP_REPLY_LENGTH)) }, `replies:${key}`)}
          />
        </Section>
      )}

      {place >= 0 && (
        <>
          <Section label={t(($) => $.editor.lanes)} note={draft.lanes.length === 0 ? t(($) => $.editor.lanes_none) : undefined}>
            {draft.lanes.map((lane) => (
              <label key={lane.key} className="flex items-center gap-2 py-0.5 text-body">
                <Checkbox
                  checked={model.lanes.length === 0 || model.lanes.includes(lane.key)}
                  disabled={!canEdit}
                  onCheckedChange={() => edit((now) => toggleStepLane(now, key, lane.key))}
                />
                <span className="min-w-0 truncate">{lane.name}</span>
              </label>
            ))}
          </Section>

          <Section label={t(($) => $.editor.zone)}>
            <FactorySelect
              className="w-full"
              label={t(($) => $.editor.zone)}
              disabled={!canEdit}
              value={step.zone_key ?? ""}
              onChange={(value) =>
                edit((now) => (value === "+" ? addZone(now, t(($) => $.editor.zone_default, { number: now.zones.length + 1 }), key) : setStepZone(now, key, value || null)))
              }
              options={[
                { value: "", label: t(($) => $.editor.zone_none) },
                ...draft.zones.map((zone) => ({ value: zone.key, label: zone.name })),
                { value: "+", label: t(($) => $.editor.zone_new) },
              ]}
            />
          </Section>
        </>
      )}

      <Section label={t(($) => $.editor.look)} note={created ? undefined : t(($) => $.editor.look_note)}>
        {(() => {
          const glyph = <StepGlyph statusKey={key} status={{ ...status, icon: look.icon ?? status.icon, color }} />;
          const swatch = (
            <ColorPicker
              value={color}
              onChange={(next) => setLook({ color: next })}
              trigger={
                <button type="button" disabled={!canEdit || catalog.entryOf(key)?.is_system} aria-label={t(($) => $.editor.look)} className="size-8 rounded-md border border-surface-border disabled:opacity-50" style={{ background: color }} />
              }
            />
          );
          return canEdit ? (
            <StepIconFold key={key} current={glyph} beside={swatch} value={look.icon ?? status.icon ?? ""} color={color} onPick={(icon) => setLook({ icon })} />
          ) : (
            <div className="flex items-center gap-2">
              {glyph}
              {swatch}
            </div>
          );
        })()}
      </Section>

      {canEdit && (
        <div className="space-y-3 border-t border-surface-border pt-4">
          {middle && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={place <= 1} onClick={() => onNudge(-1)}>
                <ArrowLeft aria-hidden />
                {t(($) => $.editor.move_earlier)}
              </Button>
              <Button variant="outline" size="sm" disabled={place >= path.length - 1} onClick={() => onNudge(1)}>
                {t(($) => $.editor.move_later)}
                <ArrowRight aria-hidden />
              </Button>
            </div>
          )}
          {key === "todo" || key === "done" || key === "cancelled" ? (
            <p className="text-caption text-muted-foreground">{t(($) => $.editor.delete_fixed)}</p>
          ) : (
            <div className="flex items-center gap-2">
              <IconButton variant="outline" size="icon-sm" className="text-destructive" label={t(($) => $.editor.delete)} onClick={onDelete}>
                <Trash2 className="size-3.5" />
              </IconButton>
              <p className="min-w-0 text-caption text-muted-foreground">
                {taskCount > 0 ? t(($) => $.editor.delete_note, { count: taskCount }) : t(($) => $.editor.delete)}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
