// What the desktop app adds to a pull request in a chat: its changes in the
// Diffs tab, and the checks that failed.

import type { ReactNode } from "react";
import { PullHostProvider, type PullHost } from "@multica/views/chat/discussion";
import { useReviewStore } from "./review/review-store";
import { isOpen } from "./shared/issue-pulls";
import { openDiffs } from "./shared/open-tab";
import { useWorkbenchStore } from "./shared/workbench-store";

const api = () => window.desktopAPI.forkWorkbench;

export const pullHost: PullHost = {
  openDiff: async (pull) => {
    const read = await api().readPulls(`${pull.repo_owner}/${pull.repo_name}`, [
      {
        number: pull.number,
        branch: pull.branch,
        open: isOpen(pull),
        additions: pull.additions ?? 0,
        deletions: pull.deletions ?? 0,
        changedFiles: pull.changed_files ?? 0,
      },
    ]);
    const code = read.pulls.find(({ number }) => number === pull.number);
    if (!read.root || !code?.ok) throw new Error("The code of this pull request is not on this computer");
    useWorkbenchStore.getState().pickRoot(read.root);
    useReviewStore.getState().setScope(read.root, { kind: "range", base: code.baseSha, head: code.headSha });
    openDiffs();
  },
  readFailures: (repo, sha, lines) => api().pullChecks.failed(repo, sha, lines),
  rerunFailed: (repo, sha) => api().pullChecks.rerun(repo, sha),
};

export function PullBridge({ children }: { children: ReactNode }) {
  return <PullHostProvider value={pullHost}>{children}</PullHostProvider>;
}
