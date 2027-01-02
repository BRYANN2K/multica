"use client";

/** One line of text a repository carries, changed in a small popover. */

import { useState, type ReactNode } from "react";
import { useUpdateProjectResource } from "@multica/core/projects";
import type { GithubRepoResourceRef, ProjectResource } from "@multica/core/types";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import type { IconComponent } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

export interface RepoTextChipProps {
  resource: ProjectResource & { resource_ref: GithubRepoResourceRef };
  readOnly: boolean;
  className: string;
}

export function RepoTextChip({
  resource,
  readOnly,
  className,
  field,
  icon: Icon,
  label,
  none,
  hint,
  hasError,
  errorText,
  failedText,
}: RepoTextChipProps & {
  field: "release_branch" | "design_file";
  icon: IconComponent;
  label: string;
  /** Shown while the repository names nothing. */
  none: string;
  hint: ReactNode;
  hasError: (draft: string) => boolean;
  errorText: string;
  failedText: string;
}) {
  const { t } = useT("projects");
  const update = useUpdateProjectResource(resource.workspace_id, resource.project_id);
  const ref = resource.resource_ref;
  const current = ref[field] ?? "";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(current);
  const invalid = hasError(draft);

  const face = (
    <>
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className={cn("max-w-32 truncate", current && "font-mono")}>{current || none}</span>
    </>
  );
  if (readOnly) {
    return (
      <span className={cn(className, current && "text-foreground")} title={label}>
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
      { resourceId: resource.id, data: { resource_ref: { ...ref, [field]: next || undefined } } },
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
            title={label}
            aria-label={`${label}: ${current || none}`}
            className={cn(className, current && "text-foreground")}
          >
            {face}
          </button>
        }
      />
      <PopoverContent align="start" className="w-72 gap-3 p-3">
        <label className="space-y-1.5">
          <span className="text-caption font-medium">{label}</span>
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
        <p className="text-caption leading-5 text-muted-foreground">{hint}</p>
        {(invalid || update.isError) && (
          <p role="alert" className="text-caption text-destructive">
            {invalid ? errorText : failedText}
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
