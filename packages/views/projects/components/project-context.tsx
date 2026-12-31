"use client";

import { useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useStore } from "zustand";
import { createOverviewDraft } from "@multica/core/projects";
import type { Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { ContentEditor, ReadonlyContent, type ContentEditorRef } from "../../editor";
import { useT } from "../../i18n";

// One writer per project for as long as the app runs: text that could not be
// saved is still there when the settings are opened again.
const drafts = new WeakMap<QueryClient, Map<string, ReturnType<typeof createOverviewDraft>>>();

export function useContextDraft(wsId: string, projectId: string) {
  const qc = useQueryClient();
  let mine = drafts.get(qc);
  if (!mine) drafts.set(qc, (mine = new Map()));
  const key = `${wsId}:${projectId}`;
  let draft = mine.get(key);
  if (!draft) mine.set(key, (draft = createOverviewDraft(qc, wsId, projectId)));
  return draft;
}

/**
 * The project's context document, saved as it is typed. A save that would
 * cover someone else's newer version waits for the person to compare.
 */
export function ProjectContext({
  project,
  writer,
  readOnly,
}: {
  project: Project;
  writer: ReturnType<typeof createOverviewDraft>;
  readOnly: boolean;
}) {
  const { t } = useT("projects");
  const { t: tModals } = useT("modals");
  const draft = useStore(writer.draft);
  const [comparing, setComparing] = useState(false);
  const editor = useRef<ContentEditorRef>(null);
  const version = project.description_revision ?? 0;
  const conflict = draft.status === "conflict";

  if (readOnly) {
    return project.description?.trim() ? (
      <ReadonlyContent content={project.description} />
    ) : (
      <p className="text-caption text-muted-foreground">{tModals(($) => $.project_settings.no_context)}</p>
    );
  }

  return (
    <div className="space-y-2">
      {(conflict || draft.status === "error") && (
        <div role="alert" className="space-y-2 rounded-lg border border-warning/25 bg-warning/5 p-3 text-caption">
          <p>
            {conflict
              ? t(($) => $.workbench.overview_conflict, { revision: version })
              : t(($) => $.workbench.overview_failed)}
          </p>
          {conflict && comparing && (
            <div className="space-y-1">
              <p className="font-medium">{t(($) => $.workbench.overview_remote)}</p>
              <pre className="max-h-40 overflow-auto font-sans whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">
                {project.description || "—"}
              </pre>
              <p className="font-medium">{t(($) => $.workbench.overview_local)}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {conflict && (
              <Button variant="outline" size="sm" aria-expanded={comparing} onClick={() => setComparing(!comparing)}>
                {comparing ? t(($) => $.workbench.overview_dismiss) : t(($) => $.workbench.overview_compare)}
              </Button>
            )}
            {conflict && comparing && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  editor.current?.flushPendingUpdate();
                  editor.current?.adoptContent(project.description ?? "");
                  writer.discard();
                  setComparing(false);
                }}
              >
                {t(($) => $.workbench.overview_reload)}
              </Button>
            )}
            {(!conflict || comparing) && (
              <Button
                size="sm"
                onClick={() => {
                  const latest = editor.current?.flushPendingUpdate() ?? draft.text;
                  if (latest !== null) void writer.retry(latest, conflict ? version : undefined);
                  setComparing(false);
                }}
              >
                {conflict ? t(($) => $.workbench.overview_keep) : t(($) => $.workbench.overview_retry)}
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="min-h-32 rounded-lg border border-border/60 px-3 py-2 focus-within:border-ring">
        <ContentEditor
          ref={editor}
          value={
            draft.text !== null && (draft.status !== "idle" || (draft.acknowledged ?? 0) > version)
              ? draft.text
              : (project.description ?? "")
          }
          placeholder={t(($) => $.detail.description_placeholder)}
          enableSlashCommands
          slashCommandMode="blocks"
          debounceMs={1000}
          deferUpdateDuringComposition
          flushPendingOnUnmount
          onUpdate={(md, base) => writer.edit(md, base, project)}
        />
      </div>
      {version > 0 && <p className="text-micro text-muted-foreground">{tModals(($) => $.project_settings.version, { version })}</p>}
    </div>
  );
}
