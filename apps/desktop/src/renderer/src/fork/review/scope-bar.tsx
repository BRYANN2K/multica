// What a review compares: uncommitted work, a branch against its base, or one commit.

import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, GitBranch, History } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { FORK_WORKTREE_HEAD, type ForkGitRefsResult, type ForkReviewScope } from "@shared/fork-workbench";
import { Picker } from "../shared/picker";
import { Segments } from "../shared/segments";
import { FetchFooter, branchGroups } from "../shared/source-picker";
import { scopeCandidates } from "../shared/queries";

const AREAS = [
  ["all", "All"],
  ["staged", "Staged"],
  ["unstaged", "Unstaged"],
] as const;

export function ScopeBar({
  root,
  refs,
  scope,
  onChange,
}: {
  root: string;
  refs: ForkGitRefsResult;
  scope: ForkReviewScope;
  onChange: (scope: ForkReviewScope) => void;
}) {
  const kinds: ReadonlyArray<readonly [ForkReviewScope["kind"], string]> = [
    ["branch", "Branch"],
    ...(refs.isBare ? [] : [["working", "Uncommitted"] as const]),
    ["commit", "Commit"],
  ];
  const pickKind = (kind: ForkReviewScope["kind"]) => {
    if (kind === scope.kind) return;
    const suggested = scopeCandidates(refs).find((candidate) => candidate.kind === kind);
    if (suggested) return onChange(suggested);
    if (kind === "branch") {
      onChange({ kind, base: refs.defaultBase, head: refs.isBare ? refs.defaultBase : FORK_WORKTREE_HEAD });
    }
  };

  const commits = refs.recentCommits;
  const at = scope.kind === "commit" ? commits.findIndex((commit) => commit.sha === scope.sha) : -1;
  const step = (to: number) => {
    const commit = commits[to];
    if (commit) onChange({ kind: "commit", sha: commit.sha });
  };

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Segments label="Compare" value={scope.kind} options={kinds} onChange={pickKind} />

      {scope.kind === "working" ? (
        <Segments
          label="Which uncommitted changes"
          value={scope.area}
          options={AREAS}
          onChange={(area) => onChange({ kind: "working", area })}
        />
      ) : null}

      {scope.kind === "branch" ? (
        <>
          <Picker
            label="Base branch"
            icon={GitBranch}
            text={<span className="font-mono">{scope.base}</span>}
            value={scope.base}
            placeholder="Search branches"
            groups={branchGroups(refs)}
            onPick={(base) => onChange({ ...scope, base })}
            footer={() => <FetchFooter root={root} />}
          />
          <ArrowLeft aria-label="receives" className="size-3.5 shrink-0 text-muted-foreground" />
          <Picker
            label="Compared branch"
            text={
              scope.head === FORK_WORKTREE_HEAD ? (
                <>
                  {refs.currentBranch ? <span className="font-mono">{refs.currentBranch}</span> : "Working copy"}
                  {refs.currentBranch ? <span className="text-muted-foreground"> + uncommitted</span> : null}
                </>
              ) : (
                <span className="font-mono">{scope.head}</span>
              )
            }
            value={scope.head}
            placeholder="Search branches"
            groups={branchGroups(
              refs,
              refs.isBare
                ? []
                : [
                    {
                      value: FORK_WORKTREE_HEAD,
                      label: "Working copy",
                      detail: "What is on disk, uncommitted work included",
                    },
                  ],
            )}
            onPick={(head) => onChange({ ...scope, head })}
            footer={() => <FetchFooter root={root} />}
          />
        </>
      ) : null}

      {scope.kind === "commit" ? (
        <>
          <Picker
            label="Commit"
            icon={History}
            className="max-w-96"
            text={
              commits[at] ? (
                <>
                  <span className="font-mono text-muted-foreground">{commits[at].shortSha}</span> {commits[at].subject}
                </>
              ) : (
                <span className="font-mono">{scope.sha.slice(0, 9)}</span>
              )
            }
            value={scope.sha}
            placeholder="Search commits"
            groups={[
              {
                items: commits.map((commit) => ({
                  value: commit.sha,
                  label: commit.subject,
                  detail: `${commit.shortSha} · ${commit.author} · ${commit.relativeDate}`,
                })),
              },
            ]}
            onPick={(sha) => onChange({ kind: "commit", sha })}
          />
          <div className="flex">
            <IconButton size="icon-xs" label="Newer commit" disabled={at <= 0} onClick={() => step(at - 1)}>
              <ChevronLeft />
            </IconButton>
            <IconButton
              size="icon-xs"
              label="Older commit"
              disabled={at < 0 || at >= commits.length - 1}
              onClick={() => step(at + 1)}
            >
              <ChevronRight />
            </IconButton>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Other comparisons worth trying when this one shows nothing. */
export function ScopeSuggestions({
  refs,
  scope,
  onChange,
}: {
  refs: ForkGitRefsResult;
  scope: ForkReviewScope;
  onChange: (scope: ForkReviewScope) => void;
}) {
  const text = { branch: "Compare the branch", working: "Uncommitted changes", commit: "Latest commit", range: "" };
  return scopeCandidates(refs)
    .filter((candidate) => candidate.kind !== scope.kind)
    .map((candidate) => (
      <Button key={candidate.kind} variant="outline" size="xs" onClick={() => onChange(candidate)}>
        {text[candidate.kind]}
        <ArrowRight />
      </Button>
    ));
}
