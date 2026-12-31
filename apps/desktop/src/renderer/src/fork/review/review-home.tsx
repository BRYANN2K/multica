// The Review mode of the desktop app: the queue, the code of this computer for
// the pull request that is open, and the local changes as a second view.

import { useMemo } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useWorkspacePaths } from "@multica/core/paths";
import { useT } from "@multica/views/i18n";
import { useNavigation } from "@multica/views/navigation";
import { ReviewQueuePage, type ReviewSelection } from "@multica/views/review-queue";
import { FORK_WORKTREE_HEAD } from "@shared/fork-workbench";
import { changesOptions, refsOptions } from "../shared/queries";
import { usePageParams } from "../shared/use-page-params";
import { useSource } from "../shared/use-source";
import { DiffsPage } from "./diffs-page";
import { IssueReviewPage } from "./issue-review-page";

/** `…/review` is the queue; `…/review/:issueId` is the queue with that task open. */
export function ReviewHome() {
  const { issueId: routed } = useParams();
  const [params, setParams] = usePageParams();
  const paths = useWorkspacePaths();
  const { pathname } = useLocation();
  const { replace } = useNavigation();
  const issueId = routed ?? params.get("issue") ?? null;
  const pullKey = params.get("pull");
  const view = params.get("view") === "local" ? "local" : "queue";
  const selected = useMemo<ReviewSelection | null>(() => (issueId ? { issueId, pullKey } : null), [issueId, pullKey]);
  const queuePath = `${paths.issues().replace(/\/issues$/, "")}/review`;

  /** The queue has one address, wherever it was opened from. */
  const go = (next: Record<string, string | undefined>) => {
    if (pathname === queuePath) return setParams(next);
    const search = new URLSearchParams(Object.entries(next).filter((entry): entry is [string, string] => Boolean(entry[1])));
    replace(`${queuePath}${search.size > 0 ? `?${search}` : ""}`);
  };

  return (
    <ReviewQueuePage
      selected={selected}
      view={view}
      onView={(next) => {
        if (next === view) return;
        go(next === "local" ? { view: "local" } : {});
      }}
      onSelect={(next) => go({ issue: next.issueId || undefined, pull: next.pullKey ?? undefined })}
      localDetail={useLocalDetail()}
      renderLocal={(queue) => <DiffsPage aside={queue} />}
      renderPull={({ issueId: open, queue, onVerdict }) => (
        <IssueReviewPage
          key={open}
          issueId={open}
          queue={{ list: queue, keep: routed ? {} : { issue: open }, onVerdict }}
        />
      )}
    />
  );
}

/** "4 files, branch x" of the folder the Diffs page would show. */
function useLocalDetail(): string {
  const { t } = useT("workbench");
  const { source } = useSource();
  const root = source?.isGitRepo ? source.path : "";
  const { data: refs } = useQuery(refsOptions(root));
  const ready = Boolean(root && refs?.ok && !refs.isBare);
  const { data: changes } = useQuery(
    changesOptions(ready ? root : "", ready ? { kind: "working", area: "all" } : null, false),
  );
  if (!source || !changes?.ok) return "";
  const branch = refs?.ok ? refs.currentBranch : "";
  const count = changes.files.length;
  if (!branch || branch === FORK_WORKTREE_HEAD) return t(($) => $.review.uncommitted_files, { count });
  return t(($) => $.review.local_detail, { count, branch });
}
