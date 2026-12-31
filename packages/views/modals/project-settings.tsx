"use client";

export interface ProjectSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onOpenChangeComplete: (open: boolean) => void;
  data: Record<string, unknown> | null;
}

/** What a project holds beside its tasks. Opened with { project_id }. */
export function ProjectSettingsDialog(_props: ProjectSettingsDialogProps) {
  return null;
}
