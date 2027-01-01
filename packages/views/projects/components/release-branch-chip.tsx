"use client";

/** The branch a repository publishes from: a merge into it puts a version online. */

import { useState } from "react";
import { useUpdateProjectResource } from "@multica/core/projects";
import type { GithubRepoResourceRef, ProjectResource } from "@multica/core/types";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Rocket } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { githubRefHasError } from "./github-ref-field";

export function ReleaseBranchChip({
  resource,
  readOnly,
  className,
}: {
  resource: ProjectResource & { resource_ref: GithubRepoResourceRef };
  readOnly: boolean;
  className: string;
}) {
  const { t } = useT("projects");
  const update = useUpdateProjectResource(resource.workspace_id, resource.project_id);
  const ref = resource.resource_ref;
  const current = ref.release_branch ?? "";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(current);
  const invalid = githubRefHasError(draft);

  const face = (
    <>
      <Rocket aria-hidden className="size-3 shrink-0" />
      <span className={cn("max-w-32 truncate", current && "font-mono")}>{current || t(($) => $.resources.release_none)}</span>
    </>
  );
  if (readOnly) {
    return (
      <span className={cn(className, current && "text-foreground")} title={t(($) => $.resources.release_label)}>
        {face}
      </span>
    );
  }

  const save = () => {
    if (update.isPending || invalid) return;
    const next = draft.trim();
    if (next === current) {
      setOpen(false);
      return;
    }
    // The server replaces the whole ref, so every other field goes along.
    update.mutate(
      { resourceId: resource.id, data: { resource_ref: { ...ref, release_branch: next || undefined } } },
      { onSuccess: () => setOpen(false) },
    );
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (update.isPending) return;
        setOpen(next);
        if (next) {
          setDraft(current);
          update.reset();
        }
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            title={t(($) => $.resources.release_label)}
            aria-label={`${t(($) => $.resources.release_label)}: ${current || t(($) => $.resources.release_none)}`}
            className={cn(className, current && "text-foreground")}
          >
            {face}
          </button>
        }
      />
      <PopoverContent align="start" className="w-72 gap-3 p-3">
        <label className="space-y-1.5">
          <span className="text-caption font-medium">{t(($) => $.resources.release_label)}</span>
          <Input
            autoFocus
            value={draft}
            maxLength={255}
            aria-invalid={invalid || undefined}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key === "Enter") {
                event.preventDefault();
                save();
              }
            }}
            className="h-8 font-mono"
          />
        </label>
        <p className="text-caption leading-5 text-muted-foreground">{t(($) => $.resources.release_hint)}</p>
        {(invalid || update.isError) && (
          <p role="alert" className="text-caption text-destructive">
            {invalid ? t(($) => $.resources.ref_error_format) : t(($) => $.resources.toast_ref_update_failed)}
          </p>
        )}
        <div className="flex justify-end gap-1.5">
          <Button variant="ghost" size="sm" disabled={update.isPending} onClick={() => setOpen(false)}>
            {t(($) => $.resources.ref_cancel)}
          </Button>
          <Button size="sm" disabled={update.isPending || invalid} onClick={save}>
            {t(($) => $.resources.ref_save)}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
