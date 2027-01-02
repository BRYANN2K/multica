"use client";

/** The ways a task of a studio can begin, as cards; and the questions of the one picked. */

import { useId } from "react";
import type { StartingPoint } from "@multica/core/types";
import { Input } from "@multica/ui/components/ui/input";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { cn } from "@multica/ui/lib/utils";
import { StartingGlyph } from "../factory/starting-glyph";
import { useT } from "../i18n";
import { AreaTiles } from "./area-tiles";

export function StartCards({ points, picked, onPick }: { points: readonly StartingPoint[]; picked: string | null; onPick: (key: string) => void }) {
  const { t } = useT("dossier");
  return (
    <div role="group" aria-label={t(($) => $.start.title)} className="grid gap-3 @md/start:grid-cols-2 @2xl/start:grid-cols-3">
      {points.map((point) => (
        <button
          key={point.key}
          type="button"
          aria-pressed={picked === point.key}
          onClick={() => onPick(point.key)}
          className="flex min-w-0 flex-col gap-2 rounded-card border bg-card px-4 py-3 text-left shadow-surface hover:border-input aria-pressed:border-brand"
        >
          <span className="flex min-w-0 items-center gap-2 text-body font-semibold">
            {/* One color on this page: the studio's. */}
            <StartingGlyph point={{ icon: point.icon }} className="size-4" />
            <span dir="auto" className="min-w-0 break-words">{point.name}</span>
          </span>
          {point.help && <span dir="auto" className="text-label break-words text-muted-foreground">{point.help}</span>}
          {point.example && (
            <span dir="auto" className="border-t pt-2 text-caption break-words text-muted-foreground">
              {t(($) => $.start.example, { example: point.example })}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function StartFields({
  point,
  answers,
  missing,
  onAnswer,
  skipped,
  onSkipped,
}: {
  point: StartingPoint;
  answers: Record<string, string>;
  /** Keys of the required questions left empty at the last try. */
  missing: readonly string[];
  onAnswer: (key: string, value: string) => void;
  skipped: readonly string[];
  onSkipped: (keys: string[]) => void;
}) {
  const { t } = useT("dossier");
  const id = useId();
  const areas = point.audit?.areas ?? [];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {areas.length > 0 && (
        <AreaTiles
          areas={areas}
          kept={areas.filter((a) => !skipped.includes(a.key)).map((a) => a.key)}
          onToggle={(key, on) => onSkipped(on ? skipped.filter((k) => k !== key) : [...skipped, key])}
        />
      )}
      {(point.fields ?? []).map((field) => {
        const wrong = missing.includes(field.key);
        const Field = field.long ? Textarea : Input;
        return (
          <div key={field.key} className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-${field.key}`} dir="auto" className="text-label font-medium">
              {field.label}
              {field.required && <span className="font-normal text-muted-foreground"> {t(($) => $.start.required)}</span>}
            </label>
            <Field
              id={`${id}-${field.key}`}
              dir="auto"
              value={answers[field.key] ?? ""}
              aria-required={field.required || undefined}
              aria-invalid={wrong || undefined}
              aria-describedby={field.help || wrong ? `${id}-${field.key}-help` : undefined}
              onChange={(event) => onAnswer(field.key, event.target.value)}
            />
            {(field.help || wrong) && (
              <p id={`${id}-${field.key}-help`} dir="auto" className={cn("text-caption", wrong ? "text-destructive" : "text-muted-foreground")}>
                {wrong ? t(($) => $.start.field_missing) : field.help}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
