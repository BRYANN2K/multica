"use client";

/**
 * The one screen a model is chosen in: from the Models table of a studio, from
 * a step of its map, from under a task's message box, and for anything else
 * that keeps a setting (an automation's own run). It shows and returns one
 * `ModelSetting`; where that is stored is the caller's business.
 */

import { useState, type ReactNode } from "react";
import type { ModelChoice } from "@multica/core/model-settings";
import { MODEL_ENDS, type ModelEnd, type ModelRow, type ModelSetting } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ArrowUp, Plus, RotateCcw, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { SegmentedToggle } from "../common/segmented-toggle";
import { useT } from "../i18n";
import { ProviderLogo } from "../runtimes/components/provider-logo";
import type { ModelCatalog } from "./catalog";

/** The most backups one setting holds, as the server refuses more. */
const MAX_BACKUPS = 8;

export interface ModelScope {
  value: string;
  options: ReadonlyArray<{ value: string; label: string; mark?: ReactNode }>;
  onChange: (value: string) => void;
  /** "chips" wraps, for as many lanes as a workflow has. */
  variant: "segmented" | "chips";
}

export interface ModelSettingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  /** Whose light stands in the header. */
  agentId?: string;
  catalog: ModelCatalog;
  scope?: ModelScope;
  /** Set at this level; absent follows `inherited`. */
  value?: ModelSetting;
  inherited: ModelChoice;
  /** The button that forgets `value`. Absent offers none. */
  resetLabel?: string;
  onReset?: () => void;
  onApply: (setting: ModelSetting) => void;
  pending?: boolean;
  /** Why nothing can be saved here; the setting is still shown. */
  readOnly?: string;
}

const asRow = (row: ModelRow): ModelRow => ({
  provider: row.provider,
  model: row.model,
  thinking_level: row.thinking_level,
});

const sameRow = (a: ModelRow, b: ModelRow) => a.provider === b.provider && a.model === b.model;

export function ModelSettingDialog(props: ModelSettingDialogProps) {
  const { open, onOpenChange, title, subtitle, agentId, scope } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[calc(100%-3rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-130"
      >
        <header className="flex shrink-0 items-center gap-3 px-5 pt-4.5">
          {agentId && <ActorAvatar actorType="agent" actorId={agentId} size="md" profileLink={false} />}
          <div className="min-w-0">
            <DialogTitle className="truncate text-title-sm font-semibold">{title}</DialogTitle>
            {subtitle && <DialogDescription className="truncate">{subtitle}</DialogDescription>}
          </div>
        </header>
        {/* A change of scope starts from what that scope says. */}
        <Body key={scope?.value ?? ""} {...props} />
      </DialogContent>
    </Dialog>
  );
}

function Heading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <h3 className="mb-2 flex items-center gap-2 text-caption font-semibold text-muted-foreground">
      {children}
      {aside && <span className="ml-auto min-w-0 truncate font-normal">{aside}</span>}
    </h3>
  );
}

function Share({ catalog, provider, short }: { catalog: ModelCatalog; provider: string; short?: boolean }) {
  const { t } = useT("model");
  if (!catalog.installed(provider)) {
    return <span className="text-warning">{t(($) => $.setting.not_installed, { machine: catalog.machine })}</span>;
  }
  const left = catalog.remaining(provider);
  if (left === undefined) return null;
  const percent = Math.round(left);
  return (
    <span className={cn("tabular-nums", catalog.low(provider) && "text-warning")}>
      {short ? t(($) => $.setting.percent, { percent }) : t(($) => $.setting.left, { percent })}
    </span>
  );
}

function Body({
  catalog,
  scope,
  value,
  inherited,
  resetLabel,
  onReset,
  onApply,
  onOpenChange,
  pending,
  readOnly,
}: ModelSettingDialogProps) {
  const { t } = useT("model");
  const [edited, setEdited] = useState<ModelSetting | null>(null);
  const [adding, setAdding] = useState(false);
  const draft: ModelSetting = edited ?? value ?? inherited.setting ?? { ...catalog.own, on_exhausted: "wait" };
  const backups = draft.fallbacks ?? [];
  const end: ModelEnd = draft.on_exhausted ?? "wait";
  const change = (patch: Partial<ModelSetting>) => setEdited({ ...draft, ...patch });

  /** The same effort on another model, when it takes it. */
  const effortOn = (model: { levels: { value: string }[] }) =>
    model.levels.some((level) => level.value === draft.thinking_level) ? draft.thinking_level : "";

  // A model chosen before but no longer listed stays on screen.
  const listed = catalog.models.some((m) => sameRow({ provider: m.provider, model: m.id, thinking_level: "" }, draft));
  const cards =
    listed || !draft.provider
      ? catalog.models
      : [{ provider: draft.provider, id: draft.model, label: catalog.labelOf(draft), levels: [] }, ...catalog.models];
  const levels = catalog.levelsOf(draft);
  const free = catalog.models.filter(
    (m) => ![draft, ...backups].some((row) => sameRow(row, { provider: m.provider, model: m.id, thinking_level: "" })),
  );
  const crossTool = backups.some((row) => row.provider !== draft.provider);

  const move = (at: number) => {
    const next = [...backups];
    next.splice(at - 1, 0, ...next.splice(at, 1));
    change({ fallbacks: next });
  };

  return (
    <>
      <div className="grid min-h-0 gap-4.5 overflow-y-auto px-5 pt-3 pb-3">
        {scope &&
          (scope.variant === "segmented" ? (
            <div className="justify-self-start">
              <SegmentedToggle
                value={scope.value}
                options={scope.options.map((o) => [o.value, o.label] as const)}
                onChange={scope.onChange}
                equalWidth={false}
              />
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {scope.options.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant={option.value === scope.value ? "secondary" : "ghost"}
                  aria-pressed={option.value === scope.value}
                  onClick={() => scope.onChange(option.value)}
                >
                  {option.mark}
                  {option.label}
                </Button>
              ))}
            </div>
          ))}

        <section>
          <Heading
            aside={
              value
                ? t(($) => $.setting.set_here)
                : t(($) => $.setting.follows, { source: t(($) => $.setting.source[inherited.source]) })
            }
          >
            {t(($) => $.setting.model)}
          </Heading>
          {catalog.loading && !cards.length ? (
            <Spinner className="size-4" aria-label={t(($) => $.setting.loading)} />
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2">
              {cards.map((model) => {
                const row = { provider: model.provider, model: model.id, thinking_level: "" };
                const chosen = sameRow(row, draft);
                return (
                  <button
                    key={`${model.provider} ${model.id}`}
                    type="button"
                    data-slot="model-card"
                    aria-pressed={chosen}
                    onClick={() =>
                      change({
                        ...row,
                        thinking_level: effortOn(model),
                        fallbacks: backups.filter((backup) => !sameRow(backup, row)),
                      })
                    }
                    className={cn(
                      "grid grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 rounded-lg border px-2.75 py-2.25 text-left text-body transition-colors focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none",
                      chosen ? "border-brand bg-brand/10" : "hover:bg-surface-hover",
                    )}
                  >
                    <ProviderLogo provider={model.provider} className="size-4" />
                    <span className="truncate" title={model.label}>{model.label}</span>
                    <span className="col-start-2 truncate text-caption text-muted-foreground">
                      <Share catalog={catalog} provider={model.provider} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section>
          <Heading>{t(($) => $.setting.effort)}</Heading>
          {levels.length ? (
            <SegmentedToggle
              value={draft.thinking_level}
              options={[
                ["", t(($) => $.setting.effort_default)] as const,
                ...levels.map((level) => [level.value, level.label] as const),
              ]}
              onChange={(thinking_level) => change({ thinking_level })}
              equalWidth={false}
              buttonClassName="px-4 py-1 text-caption"
            />
          ) : (
            <p className="text-body text-muted-foreground">
              {t(($) => $.setting.no_effort, { model: catalog.labelOf(draft) })}
            </p>
          )}
        </section>

        <section>
          <Heading aside={t(($) => $.setting.backups_hint)}>{t(($) => $.setting.backups)}</Heading>
          <div className="grid gap-1.5">
            {backups.map((row, at) => (
              <div
                key={`${row.provider} ${row.model}`}
                data-slot="model-backup"
                className="flex items-center gap-3 rounded-lg border py-1.75 pr-2 pl-2.75 text-body"
              >
                <span className="w-4 text-caption text-muted-foreground tabular-nums">{at + 1}</span>
                <ProviderLogo provider={row.provider} className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {catalog.labelOf(row)}{" "}
                  <span className="text-caption text-muted-foreground">{catalog.effortOf(row)}</span>
                </span>
                <span className="shrink-0 text-caption text-muted-foreground">
                  <Share catalog={catalog} provider={row.provider} short />
                </span>
                {at > 0 && (
                  <IconButton variant="ghost" size="icon-xs" label={t(($) => $.setting.move_up)} onClick={() => move(at)}>
                    <ArrowUp />
                  </IconButton>
                )}
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  label={t(($) => $.setting.remove)}
                  onClick={() => change({ fallbacks: backups.filter((_, i) => i !== at) })}
                >
                  <X />
                </IconButton>
              </div>
            ))}
            {adding ? (
              <div className="flex flex-wrap gap-1.5 rounded-lg border p-2">
                {free.map((model) => (
                  <Button
                    key={`${model.provider} ${model.id}`}
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      change({
                        fallbacks: [
                          ...backups,
                          { provider: model.provider, model: model.id, thinking_level: effortOn(model) },
                        ],
                      });
                      setAdding(false);
                    }}
                  >
                    <ProviderLogo provider={model.provider} className="size-3.5" />
                    {model.label}
                  </Button>
                ))}
              </div>
            ) : (
              backups.length < MAX_BACKUPS &&
              free.length > 0 && (
                <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setAdding(true)}>
                  <Plus aria-hidden />
                  {t(($) => $.setting.add_backup)}
                </Button>
              )
            )}
            {crossTool && <p className="text-caption text-muted-foreground">{t(($) => $.setting.new_conversation)}</p>}
          </div>
        </section>

        <section>
          <Heading>{t(($) => $.setting.none_left)}</Heading>
          <SegmentedToggle
            value={end}
            options={MODEL_ENDS.map((kind) => [kind, t(($) => $.setting.end[kind])] as const)}
            onChange={(on_exhausted) => change({ on_exhausted })}
            equalWidth={false}
          />
        </section>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 pt-3 pb-4">
        {readOnly && <p className="mr-auto min-w-0 text-caption text-muted-foreground">{readOnly}</p>}
        {!readOnly && value && resetLabel && onReset && (
          <Button type="button" variant="ghost" className="mr-auto" disabled={pending} onClick={onReset}>
            <RotateCcw aria-hidden />
            {resetLabel}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          {t(($) => $.setting.cancel)}
        </Button>
        <Button
          type="button"
          disabled={pending || !!readOnly || !draft.provider}
          onClick={() =>
            onApply({ ...asRow(draft), fallbacks: backups.map(asRow), on_exhausted: end })
          }
        >
          {t(($) => $.setting.apply)}
        </Button>
      </footer>
    </>
  );
}
