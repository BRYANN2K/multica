"use client";

/** The texts a section had, with who wrote each; an older one can be put back. */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { dossierVersionsOptions, sectionConflict, useWriteDossierSection } from "@multica/core/dossier/queries";
import type { IssueDossierSection } from "@multica/core/dossier/schema";
import { useWorkspaceId } from "@multica/core/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { cn } from "@multica/ui/lib/utils";
import { ReadonlyContent } from "../editor";
import { useT, useTimeAgo } from "../i18n";
import { Writer } from "./writer";

export function SectionHistory({ issueId, section, readOnly, onClose }: { issueId: string; section: IssueDossierSection; readOnly: boolean; onClose: () => void }) {
  const { t } = useT("dossier");
  const ago = useTimeAgo();
  const { data, isPending, isError, refetch } = useQuery(dossierVersionsOptions(useWorkspaceId(), issueId, section.key, section.version));
  const write = useWriteDossierSection(issueId);
  const [at, setAt] = useState(0);
  const shown = data?.[at];
  const putBack = () => {
    if (!shown) return;
    void write.mutateAsync({ key: section.key, content: shown.content, base_version: section.version }).then(onClose, (error: unknown) =>
      toast.error(t(($) => (sectionConflict(error) ? $.history.changed : $.view.save_failed)), { description: clientErrorMessage(error) }),
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[min(40rem,85vh)] flex-col gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t(($) => $.history.title, { name: section.title })}</DialogTitle>
        </DialogHeader>
        {isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : isError ? (
          <div role="alert" className="flex items-center gap-2 text-label text-muted-foreground">
            {t(($) => $.history.failed)}
            <Button size="xs" variant="outline" onClick={() => void refetch()}>{t(($) => $.view.retry)}</Button>
          </div>
        ) : !shown ? (
          <p className="text-label text-muted-foreground">{t(($) => $.history.none)}</p>
        ) : (
          <div className="grid min-h-0 flex-1 gap-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
            <ol aria-label={t(($) => $.history.versions)} className="flex max-h-40 min-h-0 flex-col gap-0.5 overflow-y-auto sm:max-h-none">
              {data.map((version, i) => (
                <li key={`${version.revision}:${i}`}>
                  <button
                    type="button"
                    aria-current={i === at ? "true" : undefined}
                    onClick={() => setAt(i)}
                    className="flex w-full min-w-0 flex-col rounded-md px-2 py-1.5 text-left hover:bg-accent aria-[current=true]:bg-accent"
                  >
                    <Writer type={version.updated_by_type} id={version.updated_by_id} className="text-label" />
                    <span className="text-caption text-muted-foreground">
                      {i === 0 ? t(($) => $.history.now) : version.updated_at ? ago(version.updated_at) : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="flex min-h-0 min-w-0 flex-col gap-3">
              <div tabIndex={0} className={cn("min-h-24 flex-1 overflow-y-auto rounded-md border px-3 py-2")}>
                {shown.content.trim() ? (
                  <ReadonlyContent content={shown.content} className="text-body" />
                ) : (
                  <p className="text-label text-muted-foreground">{t(($) => $.history.empty)}</p>
                )}
              </div>
              {!readOnly && at > 0 && (
                <Button size="sm" variant="outline" className="self-start" disabled={write.isPending} onClick={putBack}>
                  {t(($) => $.history.restore)}
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
