"use client";

/** Where a task goes once its work is merged, and once that merge publishes. */

import { useT } from "../i18n";
import { afterMergeSteps, type Draft } from "./draft";
import { FactorySelect } from "./select";
import { Section } from "./step-editor";

export function AfterMergeFields({
  draft,
  edit,
  canEdit,
  nameOf,
}: {
  draft: Draft;
  edit: (next: (now: Draft) => Draft) => void;
  canEdit: boolean;
  nameOf: (key: string) => string;
}) {
  const { t } = useT("factory");
  const steps = afterMergeSteps(draft).map((key) => ({ value: key, label: nameOf(key) }));
  const rows = [
    { field: "merged_status_key", label: t(($) => $.editor.after_merge_merged), none: t(($) => $.editor.after_merge_workspace) },
    { field: "released_status_key", label: t(($) => $.editor.after_merge_released), none: t(($) => $.editor.after_merge_same) },
  ] as const;
  return (
    <Section label={t(($) => $.editor.after_merge)} note={t(($) => $.editor.after_merge_note)}>
      {rows.map(({ field, label, none }) => (
        <div key={field} className="flex items-center justify-between gap-3 py-0.5 text-body">
          <span className="min-w-0 flex-1">{label}</span>
          <FactorySelect
            label={label}
            value={draft[field] ?? ""}
            options={[{ value: "", label: none }, ...steps]}
            disabled={!canEdit}
            onChange={(key) => edit((now) => ({ ...now, [field]: key || undefined }))}
            className="max-w-44"
          />
        </div>
      ))}
    </Section>
  );
}
