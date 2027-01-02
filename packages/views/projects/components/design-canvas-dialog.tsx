"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { normalizeCanvasUrl, type DesignCanvasResource } from "@multica/core/design-canvas";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useCreateProjectResource, useUpdateProjectResource } from "@multica/core/projects";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { Label } from "@multica/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@multica/ui/components/ui/select";
import { toast } from "sonner";
import { useT } from "../../i18n";

const NO_STUDIO = "none";

/** Adds a design canvas to a project, or edits `resource` when given. */
export function DesignCanvasDialog({
  projectId,
  resource,
  open,
  onOpenChange,
}: {
  projectId: string;
  resource?: DesignCanvasResource;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Mounted only while open, so each opening starts from the stored values. */}
      {open && (
        <DesignCanvasForm projectId={projectId} resource={resource} onClose={() => onOpenChange(false)} />
      )}
    </Dialog>
  );
}

function DesignCanvasForm({
  projectId,
  resource,
  onClose,
}: {
  projectId: string;
  resource?: DesignCanvasResource;
  onClose: () => void;
}) {
  const { t } = useT("projects");
  const wsId = useWorkspaceId();
  const { data: workflows = [] } = useQuery(issueWorkflowListOptions(wsId));
  const createResource = useCreateProjectResource(wsId, projectId);
  const updateResource = useUpdateProjectResource(wsId, projectId);
  const [url, setUrl] = useState(resource?.resource_ref.url ?? "");
  const [studio, setStudio] = useState(resource?.resource_ref.workflow_id || NO_STUDIO);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valid = normalizeCanvasUrl(url) !== null;
  const invalid = url.trim() !== "" && !valid;

  const studios = [
    { value: NO_STUDIO, label: t(($) => $.resources.canvas_no_studio) },
    ...workflows.map((w) => ({ value: w.id, label: w.name })),
  ];
  // A deleted workflow, or a list not loaded yet: keep the stored id selectable.
  if (!studios.some((s) => s.value === studio)) {
    studios.push({ value: studio, label: t(($) => $.resources.canvas_unknown_studio) });
  }

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    // The server replaces the whole ref, so carry the other fields over.
    const ref = {
      ...resource?.resource_ref,
      url: url.trim(),
      workflow_id: studio === NO_STUDIO ? undefined : studio,
    };
    try {
      if (resource) {
        await updateResource.mutateAsync({ resourceId: resource.id, data: { resource_ref: ref } });
        toast.success(t(($) => $.resources.toast_canvas_updated));
      } else {
        await createResource.mutateAsync({ resource_type: "design_canvas", resource_ref: ref });
        toast.success(t(($) => $.resources.toast_canvas_added));
      }
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : t(($) => $.resources.toast_canvas_failed),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>
          {resource ? t(($) => $.resources.canvas_edit_title) : t(($) => $.resources.canvas_add_title)}
        </DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="design-canvas-url">{t(($) => $.resources.canvas_url_label)}</Label>
          <Input
            id="design-canvas-url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com/c/…"
            aria-invalid={invalid}
            spellCheck={false}
            autoFocus
          />
          {invalid && (
            <p className="text-caption text-destructive">{t(($) => $.resources.canvas_url_invalid)}</p>
          )}
        </div>
        {(workflows.length > 0 || studio !== NO_STUDIO) && (
          <div className="space-y-1.5">
            <Label>{t(($) => $.resources.canvas_studio_label)}</Label>
            <Select value={studio} items={studios} onValueChange={(next) => setStudio(next ?? NO_STUDIO)}>
              <SelectTrigger aria-label={t(($) => $.resources.canvas_studio_label)} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {studios.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    <span dir="auto" className="truncate">{option.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-caption text-muted-foreground">{t(($) => $.resources.canvas_studio_hint)}</p>
          </div>
        )}
        {error && <p className="break-words text-caption text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={saving}>
            {t(($) => $.resources.mode_cancel)}
          </Button>
          <Button type="submit" size="sm" disabled={!valid || saving} aria-busy={saving}>
            {resource ? t(($) => $.resources.canvas_save) : t(($) => $.resources.canvas_add_confirm)}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
