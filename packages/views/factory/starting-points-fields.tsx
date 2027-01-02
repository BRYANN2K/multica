"use client";

/** The starting points of a workflow, edited beside its lanes. */

import { useState } from "react";
import { SECTION_KINDS, type DossierSectionTemplate, type StartingPoint, type StartField } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Input } from "@multica/ui/components/ui/input";
import { Switch } from "@multica/ui/components/ui/switch";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, X } from "@multica/ui/icons";
import { ColorPicker, COLOR_PICKER_PRESETS } from "../common/color-picker";
import { useT } from "../i18n";
import type { Draft } from "./draft";
import { StepIconFold } from "./icon-picker";
import { FactorySelect } from "./select";
import { Section } from "./step-editor";
import { StartingGlyph } from "./starting-glyph";
import {
  addPoint,
  freshKey,
  moveItem,
  movePoint,
  patchPoint,
  pointsOf,
  removePoint,
  startingProblem,
  toKey,
} from "./starting-points-draft";
import { STARTING_TEMPLATES, templatePoint } from "./starting-templates";

type Edit = (next: (now: Draft) => Draft, tag?: string) => void;

export function StartingPointsFields({ draft, edit, canEdit }: { draft: Draft; edit: Edit; canEdit: boolean }) {
  const { t } = useT("dossier");
  const [open, setOpen] = useState<number | null>(null);
  const points = pointsOf(draft);
  const problem = startingProblem(points);
  const add = (point: StartingPoint) => {
    edit((now) => addPoint(now, point));
    setOpen(points.length);
  };
  return (
    <Section label={t(($) => $.editor.title)} note={points.length === 0 ? t(($) => $.editor.none) : undefined}>
      {points.length > 0 && (
        <ul className="space-y-1">
          {points.map((point, index) => (
            // The index is the identity: a key being typed would remount the field.
            <li key={index} className="min-w-0 rounded-md border border-surface-border">
              <div className="flex min-w-0 items-center gap-1 p-1">
                <button
                  type="button"
                  aria-expanded={open === index}
                  onClick={() => setOpen(open === index ? null : index)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1 py-1 text-left text-label hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {open === index ? <ChevronDown aria-hidden className="size-3.5 shrink-0" /> : <ChevronRight aria-hidden className="size-3.5 shrink-0" />}
                  <StartingGlyph point={point} />
                  <span className="min-w-0 flex-1 truncate">{point.name}</span>
                </button>
                {canEdit && (
                  <>
                    <IconButton variant="ghost" size="icon-sm" label={t(($) => $.editor.move_up)} disabled={index === 0} onClick={() => { edit((now) => movePoint(now, index, index - 1)); setOpen(null); }}>
                      <ArrowUp className="size-3.5" />
                    </IconButton>
                    <IconButton variant="ghost" size="icon-sm" label={t(($) => $.editor.move_down)} disabled={index === points.length - 1} onClick={() => { edit((now) => movePoint(now, index, index + 1)); setOpen(null); }}>
                      <ArrowDown className="size-3.5" />
                    </IconButton>
                    <IconButton variant="ghost" size="icon-sm" label={t(($) => $.editor.remove, { name: point.name })} onClick={() => { edit((now) => removePoint(now, index)); setOpen(null); }}>
                      <X className="size-3.5" />
                    </IconButton>
                  </>
                )}
              </div>
              {open === index && <PointFields draft={draft} point={point} index={index} edit={edit} canEdit={canEdit} />}
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert" className="text-caption text-destructive">{t(($) => $.editor.invalid, { name: problem })}</p>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => add({ key: "start", name: t(($) => $.editor.new_name) })}>
            <Plus aria-hidden />
            {t(($) => $.editor.add)}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
              {t(($) => $.editor.add_template)}
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {STARTING_TEMPLATES.map((template) => (
                <DropdownMenuItem
                  key={template.id}
                  onClick={() => add(templatePoint(template.id, (path) => t(($) => path.split(".").reduce<any>((at, key) => at[key], $.templates) as string)))}
                >
                  {t(($) => $.templates[template.id].name)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </Section>
  );
}

function PointFields({ draft, point, index, edit, canEdit }: { draft: Draft; point: StartingPoint; index: number; edit: Edit; canEdit: boolean }) {
  const { t } = useT("dossier");
  const patch = (value: Partial<StartingPoint>, tag: string) => edit((now) => patchPoint(now, index, value), `start:${index}:${tag}`);
  const text = (field: "name" | "help" | "example", label: string, max: number) => (
    <Input
      value={point[field] ?? ""}
      maxLength={max}
      readOnly={!canEdit}
      aria-label={label}
      placeholder={label}
      onChange={(e) => patch({ [field]: e.target.value }, field)}
      className="h-8"
    />
  );
  const color = point.color || COLOR_PICKER_PRESETS[6]!;
  const sections = point.sections ?? [];
  const fields = point.fields ?? [];
  const areas = point.audit?.areas ?? [];
  return (
    <div className="space-y-3 border-t border-surface-border p-2">
      <div className="space-y-1.5">
        {text("name", t(($) => $.editor.name), 64)}
        {text("help", t(($) => $.editor.help), 256)}
        {text("example", t(($) => $.editor.example), 128)}
        <LabelsInput value={point.labels ?? []} canEdit={canEdit} onChange={(labels) => patch({ labels }, "labels")} />
        {canEdit && (
          <StepIconFold
            current={<StartingGlyph point={point} />}
            beside={
              <ColorPicker
                value={color}
                onChange={(next) => patch({ color: next }, "color")}
                trigger={<button type="button" aria-label={t(($) => $.editor.color)} className="size-8 rounded-md border border-surface-border" style={{ background: color }} />}
              />
            }
            value={point.icon ?? ""}
            color={color}
            onPick={(icon) => patch({ icon }, "icon")}
          />
        )}
        {draft.lanes.length > 0 && (
          <div className="flex items-center justify-between gap-3 text-body">
            <span>{t(($) => $.editor.lane)}</span>
            <FactorySelect
              label={t(($) => $.editor.lane)}
              value={point.lane_key ?? ""}
              disabled={!canEdit}
              options={[{ value: "", label: t(($) => $.editor.lane_default) }, ...draft.lanes.map((l) => ({ value: l.key, label: l.name }))]}
              onChange={(lane) => patch({ lane_key: lane || undefined }, "lane")}
              className="max-w-44"
            />
          </div>
        )}
      </div>

      <Group
        title={t(($) => $.editor.sections)}
        items={sections}
        canEdit={canEdit}
        addLabel={t(($) => $.editor.section_add)}
        onAdd={() => patch({ sections: [...sections, { key: freshKey("section", sections), title: t(($) => $.editor.section_new), kind: "text" }] }, "sections")}
        onChange={(next) => patch({ sections: next }, "sections")}
        nameOf={(s) => s.title}
        render={(section: DossierSectionTemplate, change) => (
          <>
            <Input value={section.title} maxLength={80} readOnly={!canEdit} aria-label={t(($) => $.editor.section_title)} onChange={(e) => change({ title: e.target.value.replace(/[{}]/g, "") })} className="h-8" />
            <div className="flex gap-1.5">
              <FactorySelect
                label={t(($) => $.editor.section_kind)}
                value={section.kind ?? "text"}
                disabled={!canEdit}
                options={[
                  ...SECTION_KINDS.map((kind) => ({ value: kind as string, label: t(($) => $.kind[kind]) })),
                  // A kind of a newer server stays as it is until another is chosen.
                  ...(section.kind && !(SECTION_KINDS as readonly string[]).includes(section.kind) ? [{ value: section.kind, label: section.kind }] : []),
                ]}
                onChange={(kind) => change({ kind })}
                className="max-w-44"
              />
              <KeyInput value={section.key} canEdit={canEdit} onChange={(key) => change({ key })} />
            </div>
            <Input value={section.help ?? ""} maxLength={500} readOnly={!canEdit} aria-label={t(($) => $.editor.section_help)} placeholder={t(($) => $.editor.section_help)} onChange={(e) => change({ help: e.target.value })} className="h-8" />
          </>
        )}
      />

      <Group
        title={t(($) => $.editor.fields)}
        items={fields}
        canEdit={canEdit}
        addLabel={t(($) => $.editor.field_add)}
        onAdd={() => patch({ fields: [...fields, { key: freshKey("field", fields), label: t(($) => $.editor.field_new) }] }, "fields")}
        onChange={(next) => patch({ fields: next }, "fields")}
        nameOf={(f) => f.label}
        render={(field: StartField, change) => (
          <>
            <Input value={field.label} maxLength={80} readOnly={!canEdit} aria-label={t(($) => $.editor.field_label)} onChange={(e) => change({ label: e.target.value })} className="h-8" />
            <div className="flex flex-wrap items-center gap-3 text-caption text-muted-foreground">
              <KeyInput value={field.key} canEdit={canEdit} onChange={(key) => change({ key })} />
              <label className="flex items-center gap-1.5">
                <Switch size="sm" checked={!!field.long} disabled={!canEdit} onCheckedChange={(long) => change({ long })} />
                {t(($) => $.editor.field_long)}
              </label>
              <label className="flex items-center gap-1.5">
                <Switch size="sm" checked={!!field.required} disabled={!canEdit} onCheckedChange={(required) => change({ required })} />
                {t(($) => $.editor.field_required)}
              </label>
            </div>
          </>
        )}
      />

      {fields.length > 0 && (
        <div className="space-y-1">
          <label className="flex items-center justify-between gap-3 text-body">
            {t(($) => $.editor.first_step_done)}
            <Switch size="sm" checked={!!point.first_step_done} disabled={!canEdit} onCheckedChange={(on) => patch({ first_step_done: on || undefined }, "first-step")} />
          </label>
          <p className="text-caption text-muted-foreground">{t(($) => $.editor.first_step_done_note)}</p>
        </div>
      )}

      <label className="flex items-center justify-between gap-3 text-body">
        {t(($) => $.editor.audit)}
        <Switch size="sm" checked={!!point.audit} disabled={!canEdit} onCheckedChange={(on) => patch({ audit: on ? { areas: [] } : undefined }, "audit")} />
      </label>
      {point.audit && (
        <Group
          title={t(($) => $.editor.areas)}
          items={areas}
          canEdit={canEdit}
          addLabel={t(($) => $.editor.area_add)}
          onAdd={() => patch({ audit: { areas: [...areas, { key: freshKey("area", areas), name: t(($) => $.editor.area_new) }] } }, "areas")}
          onChange={(next) => patch({ audit: { areas: next } }, "areas")}
          nameOf={(a) => a.name}
          render={(area, change) => (
            <>
              <div className="flex gap-1.5">
                <Input value={area.name} maxLength={64} readOnly={!canEdit} aria-label={t(($) => $.editor.area_name)} onChange={(e) => change({ name: e.target.value })} className="h-8 min-w-0 flex-1" />
                <KeyInput value={area.key} canEdit={canEdit} onChange={(key) => change({ key })} />
              </div>
              <Input value={area.help ?? ""} maxLength={256} readOnly={!canEdit} aria-label={t(($) => $.editor.area_help)} placeholder={t(($) => $.editor.area_help)} onChange={(e) => change({ help: e.target.value })} className="h-8" />
            </>
          )}
        />
      )}
    </div>
  );
}

/** Labels of Linear or GitHub, separated by commas; what is typed stays as typed. */
function LabelsInput({ value, canEdit, onChange }: { value: readonly string[]; canEdit: boolean; onChange: (labels: string[]) => void }) {
  const { t } = useT("dossier");
  const [typed, setTyped] = useState(value.join(", "));
  const read = (text: string) => text.split(",").map((label) => label.trim()).filter(Boolean);
  const same = read(typed).join("\n") === value.join("\n");
  return (
    <Input
      value={same ? typed : value.join(", ")}
      readOnly={!canEdit}
      aria-label={t(($) => $.editor.labels)}
      title={t(($) => $.editor.labels)}
      placeholder={t(($) => $.editor.labels)}
      onChange={(e) => {
        setTyped(e.target.value);
        onChange(read(e.target.value));
      }}
      className="h-8"
    />
  );
}

/** The stable name agents and the CLI use: typed, never derived from a title that changes. */
function KeyInput({ value, canEdit, onChange }: { value: string; canEdit: boolean; onChange: (key: string) => void }) {
  const { t } = useT("dossier");
  return (
    <Input
      value={value}
      maxLength={32}
      readOnly={!canEdit}
      spellCheck={false}
      aria-label={t(($) => $.editor.key)}
      title={t(($) => $.editor.key)}
      onChange={(e) => onChange(toKey(e.target.value))}
      className="h-8 w-32 shrink-0 font-mono text-caption"
    />
  );
}

function Group<T extends object>({
  title,
  items,
  canEdit,
  addLabel,
  onAdd,
  onChange,
  nameOf,
  render,
}: {
  title: string;
  items: readonly T[];
  canEdit: boolean;
  addLabel: string;
  onAdd: () => void;
  onChange: (next: T[]) => void;
  nameOf: (item: T) => string;
  render: (item: T, change: (value: Partial<T>) => void) => React.ReactNode;
}) {
  const { t } = useT("dossier");
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1 text-caption font-medium text-muted-foreground">{title}</legend>
      {items.map((item, index) => (
        <div key={index} className="flex min-w-0 gap-1">
          <div className="min-w-0 flex-1 space-y-1.5">
            {render(item, (value) => onChange(items.map((x, i) => (i === index ? { ...x, ...value } : x))))}
          </div>
          {canEdit && (
            <div className="flex shrink-0 flex-col">
              <IconButton variant="ghost" size="icon-xs" label={t(($) => $.editor.move_up)} disabled={index === 0} onClick={() => onChange(moveItem(items, index, index - 1))}>
                <ArrowUp className="size-3" />
              </IconButton>
              <IconButton variant="ghost" size="icon-xs" label={t(($) => $.editor.remove, { name: nameOf(item) })} onClick={() => onChange(items.filter((_, i) => i !== index))}>
                <X className="size-3" />
              </IconButton>
            </div>
          )}
        </div>
      ))}
      {canEdit && (
        <Button variant="ghost" size="xs" onClick={onAdd}>
          <Plus aria-hidden />
          {addLabel}
        </Button>
      )}
    </fieldset>
  );
}
