"use client";

/** What belongs to the whole factory: its name, lanes, zones and what it keeps apart. */

import { useEffect, useRef } from "react";
import type { Project } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Input } from "@multica/ui/components/ui/input";
import { Switch } from "@multica/ui/components/ui/switch";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { Copy, Plus, Trash2, X } from "@multica/ui/icons";
import { useT } from "../i18n";
import { AfterMergeFields } from "./after-merge-fields";
import { addLane, addStep, blankStep, patchLane, patchZone, removeLane, removeStep, removeZone, setUpkeepLane, type Draft } from "./draft";
import { Section } from "./step-editor";
import { laneLetters } from "./model";
import { PassingFields } from "./passing-fields";
import { StartingPointsFields } from "./starting-points-fields";

export function FactorySettings({
  draft,
  edit,
  canEdit,
  isDefault,
  usedBy,
  nameOf,
  onDuplicate,
  onDelete,
  naming,
  onNamed,
}: {
  draft: Draft;
  edit: (next: (now: Draft) => Draft, tag?: string) => void;
  canEdit: boolean;
  isDefault: boolean;
  usedBy: readonly Project[];
  nameOf: (key: string) => string;
  /** Absent for a factory not saved yet, or without the right to create one. */
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** The name is what is missing: the field takes the caret. */
  naming?: boolean;
  onNamed?: () => void;
}) {
  const { t } = useT("factory");
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!naming) return;
    // After the panel has taken focus for itself.
    const frame = requestAnimationFrame(() => {
      nameField.current?.focus();
      onNamed?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [naming, onNamed]);
  const has = (key: string) => draft.steps.some((s) => s.status_key === key);
  const keep = (key: "backlog" | "blocked", on: boolean) =>
    edit((now) => (on ? addStep(now, blankStep(key), 0) : removeStep(now, key)));

  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-1 pb-6">
      <Section label={t(($) => $.editor.factory_name)}>
        <Input
          ref={nameField}
          value={draft.name}
          maxLength={64}
          readOnly={!canEdit || isDefault}
          aria-label={t(($) => $.editor.factory_name)}
          onChange={(e) => edit((now) => ({ ...now, name: e.target.value }), "name")}
          className="h-8"
        />
      </Section>
      <Section label={t(($) => $.editor.factory_description)}>
        <Textarea
          rows={2}
          maxLength={256}
          value={draft.description}
          readOnly={!canEdit}
          aria-label={t(($) => $.editor.factory_description)}
          onChange={(e) => edit((now) => ({ ...now, description: e.target.value }), "description")}
        />
      </Section>

      <Section label={t(($) => $.editor.aside)}>
        {(["backlog", "blocked"] as const).map((key) => (
          <label key={key} className="flex items-center justify-between gap-3 py-0.5 text-body">
            {key === "backlog" ? t(($) => $.editor.with_backlog) : t(($) => $.editor.with_blocked)}
            <Switch size="sm" checked={has(key)} disabled={!canEdit} onCheckedChange={(on) => keep(key, on)} />
          </label>
        ))}
      </Section>

      <AfterMergeFields draft={draft} edit={edit} canEdit={canEdit} nameOf={nameOf} />

      <Section label={t(($) => $.map.lanes)} note={draft.lanes.length === 0 ? t(($) => $.editor.lanes_none) : undefined}>
        <ul className="space-y-3">
          {draft.lanes.map((lane) => (
            <li key={lane.key} className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Input
                  value={lane.name}
                  maxLength={64}
                  readOnly={!canEdit}
                  aria-label={t(($) => $.editor.lane_name)}
                  onChange={(e) => edit((now) => patchLane(now, lane.key, { name: e.target.value }), `lane:${lane.key}`)}
                  className="h-8 min-w-0 flex-1"
                />
                <Input
                  value={lane.letter ?? ""}
                  maxLength={2}
                  readOnly={!canEdit}
                  aria-label={t(($) => $.editor.lane_letter, { name: lane.name })}
                  title={t(($) => $.editor.lane_letter, { name: lane.name })}
                  placeholder={laneLetters(draft.lanes)[lane.key]}
                  onChange={(e) => edit((now) => patchLane(now, lane.key, { letter: e.target.value }), `letter:${lane.key}`)}
                  className="h-8 w-11 shrink-0 px-1 text-center"
                />
                {canEdit && (
                  <IconButton variant="ghost" size="icon-sm" label={t(($) => $.editor.lane_remove, { name: lane.name })} onClick={() => edit((now) => removeLane(now, lane.key))}>
                    <X className="size-3.5" />
                  </IconButton>
                )}
              </div>
              <Input
                value={lane.rule ?? ""}
                maxLength={256}
                readOnly={!canEdit}
                aria-label={t(($) => $.editor.lane_rule)}
                placeholder={t(($) => $.editor.lane_rule)}
                onChange={(e) => edit((now) => patchLane(now, lane.key, { rule: e.target.value }), `rule:${lane.key}`)}
                className="h-8"
              />
              <Input
                value={lane.note ?? ""}
                maxLength={256}
                readOnly={!canEdit}
                aria-label={t(($) => $.editor.lane_note)}
                placeholder={t(($) => $.editor.lane_note)}
                onChange={(e) => edit((now) => patchLane(now, lane.key, { note: e.target.value }), `note:${lane.key}`)}
                className="h-8"
              />
              <label className="flex items-center gap-2 text-caption text-muted-foreground">
                <input type="radio" name="default-lane" checked={draft.default_lane_key === lane.key} disabled={!canEdit} onChange={() => edit((now) => ({ ...now, default_lane_key: lane.key }))} />
                {t(($) => $.editor.lane_default)}
              </label>
              <label className="flex items-center gap-2 text-caption text-muted-foreground">
                <Checkbox checked={!!lane.upkeep} disabled={!canEdit} onCheckedChange={(on) => edit((now) => setUpkeepLane(now, on ? lane.key : null))} />
                {t(($) => $.editor.lane_upkeep)}
              </label>
            </li>
          ))}
        </ul>
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => edit((now) => addLane(now, t(($) => $.editor.lane_new, { number: now.lanes.length + 1 })))}>
            <Plus aria-hidden />
            {t(($) => $.editor.lane_add)}
          </Button>
        )}
      </Section>

      <StartingPointsFields draft={draft} edit={edit} canEdit={canEdit} />

      <PassingFields draft={draft} edit={edit} canEdit={canEdit} nameOf={nameOf} />

      {draft.zones.length > 0 && (
        <Section label={t(($) => $.edit.palette_zone)}>
          <ul className="space-y-3">
            {draft.zones.map((zone) => (
              <li key={zone.key} className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <Input value={zone.name} maxLength={64} readOnly={!canEdit} aria-label={t(($) => $.editor.zone_name)} onChange={(e) => edit((now) => patchZone(now, zone.key, { name: e.target.value }), `zone:${zone.key}`)} className="h-8 min-w-0 flex-1" />
                  {canEdit && (
                    <IconButton variant="ghost" size="icon-sm" label={t(($) => $.editor.zone_remove, { name: zone.name })} onClick={() => edit((now) => removeZone(now, zone.key))}>
                      <X className="size-3.5" />
                    </IconButton>
                  )}
                </div>
                <Input value={zone.note ?? ""} maxLength={128} readOnly={!canEdit} aria-label={t(($) => $.editor.zone_note)} placeholder={t(($) => $.editor.zone_note)} onChange={(e) => edit((now) => patchZone(now, zone.key, { note: e.target.value }), `note:${zone.key}`)} className="h-8" />
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="space-y-2 border-t border-surface-border pt-4">
        <p className="text-caption text-muted-foreground">
          {isDefault ? t(($) => $.editor.used_default) : usedBy.length ? `${t(($) => $.editor.used_by, { count: usedBy.length })} : ${usedBy.map((p) => p.title).join(", ")}` : t(($) => $.editor.unused)}
        </p>
        <div className="flex flex-wrap gap-2">
          {onDuplicate && (
            <Button variant="outline" size="sm" onClick={onDuplicate}>
              <Copy aria-hidden />
              {t(($) => $.editor.duplicate)}
            </Button>
          )}
          {onDelete && (
            <Button variant="outline" size="sm" className="text-destructive" disabled={usedBy.length > 0} onClick={onDelete}>
              <Trash2 aria-hidden />
              {t(($) => $.editor.delete_factory)}
            </Button>
          )}
        </div>
        {onDelete && usedBy.length > 0 && <p className="text-caption text-muted-foreground">{t(($) => $.editor.delete_factory_in_use)}</p>}
      </div>
    </div>
  );
}
