"use client";

/** What a task does and takes along when it is passed to another studio. */

import type { ContractField } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Plus, X } from "@multica/ui/icons";
import { useT } from "../i18n";
import { handedSteps, type Draft } from "./draft";
import { FactorySelect } from "./select";
import { freshKey, toKey, validKey } from "./starting-points-draft";
import { Section } from "./step-editor";

/** As many as the server takes. */
export const MAX_CONTRACT_FIELDS = 20;

export function PassingFields({
  draft,
  edit,
  canEdit,
  nameOf,
}: {
  draft: Draft;
  edit: (next: (now: Draft) => Draft, tag?: string) => void;
  canEdit: boolean;
  nameOf: (key: string) => string;
}) {
  const { t } = useT("dossier");
  const fields = draft.contract_fields ?? [];
  const change = (next: (now: ContractField[]) => ContractField[], tag?: string) =>
    edit((now) => ({ ...now, contract_fields: next(now.contract_fields ?? []) }), tag);
  const patch = (index: number, value: Partial<ContractField>, tag: string) =>
    change((now) => now.map((f, i) => (i === index ? { ...f, ...value } : f)), `contract:${index}:${tag}`);
  const keys = fields.map((f) => f.key);
  const broken = fields.some((f, i) => !f.name.trim() || !validKey(f.key) || keys.indexOf(f.key) !== i);
  return (
    <Section label={t(($) => $.editor.passing)}>
      <div className="flex items-center justify-between gap-3 py-0.5 text-body">
        <span className="min-w-0 flex-1">{t(($) => $.editor.passing_to)}</span>
        <FactorySelect
          label={t(($) => $.editor.passing_to)}
          value={draft.handed_status_key ?? ""}
          options={[{ value: "", label: t(($) => $.editor.passing_stay) }, ...handedSteps(draft).map((key) => ({ value: key, label: nameOf(key) }))]}
          disabled={!canEdit}
          onChange={(key) => edit((now) => ({ ...now, handed_status_key: key }))}
          className="max-w-44"
        />
      </div>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1 text-caption font-medium text-muted-foreground">{t(($) => $.editor.contract)}</legend>
        {fields.map((field, index) => (
          // The index is the identity: a key being typed would remount the field.
          <div key={index} className="space-y-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <Input
                value={field.name}
                maxLength={64}
                readOnly={!canEdit}
                aria-label={t(($) => $.editor.contract_name)}
                onChange={(e) => patch(index, { name: e.target.value }, "name")}
                className="h-8 min-w-0 flex-1"
              />
              {canEdit && (
                <IconButton variant="ghost" size="icon-sm" label={t(($) => $.editor.contract_remove, { name: field.name })} onClick={() => change((now) => now.filter((_, i) => i !== index))}>
                  <X className="size-3.5" />
                </IconButton>
              )}
            </div>
            <Input
              value={field.key}
              maxLength={32}
              readOnly={!canEdit}
              spellCheck={false}
              aria-label={t(($) => $.editor.key)}
              title={t(($) => $.editor.key)}
              onChange={(e) => patch(index, { key: toKey(e.target.value) }, "key")}
              className="h-8 font-mono text-caption"
            />
            <FactorySelect
              label={t(($) => $.editor.contract_source)}
              value={field.source ?? ""}
              disabled={!canEdit}
              onChange={(source) => patch(index, { source: source || undefined }, "source")}
              options={[
                { value: "", label: t(($) => $.editor.contract_source_none) },
                { value: "screens", label: t(($) => $.editor.contract_source_screens) },
                // One a newer app knows stays as it is.
                ...(field.source && field.source !== "screens" ? [{ value: field.source, label: field.source }] : []),
              ]}
              className="w-full"
            />
            {field.key && <p className="text-caption break-words text-muted-foreground">{t(($) => $.editor.contract_key, { key: field.key })}</p>}
          </div>
        ))}
        {broken && <p role="alert" className="text-caption text-destructive">{t(($) => $.editor.contract_invalid)}</p>}
        {canEdit && fields.length < MAX_CONTRACT_FIELDS && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => change((now) => [...now, { key: freshKey("field", now), name: t(($) => $.editor.contract_new) }])}
          >
            <Plus aria-hidden />
            {t(($) => $.editor.contract_add)}
          </Button>
        )}
      </fieldset>
    </Section>
  );
}
