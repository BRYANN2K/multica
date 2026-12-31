"use client";

// Stand-in for the review queue until its page lands: a way to the local changes.

import { useWorkspacePaths } from "@multica/core/paths";
import { useT } from "../i18n";
import { BreadcrumbHeader } from "../layout/breadcrumb-header";
import { AppLink } from "../navigation";

export function ReviewQueuePage() {
  const { t } = useT("window");
  const slugRoot = useWorkspacePaths().issues().replace(/\/issues$/, "");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbHeader segments={[]} leaf={<span className="truncate font-medium">{t(($) => $.modes.review)}</span>} />
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        <AppLink href={`${slugRoot}/diffs`} className="rounded-md px-2 py-1 text-body text-muted-foreground underline">
          {t(($) => $.strip.changes)}
        </AppLink>
      </div>
    </div>
  );
}
