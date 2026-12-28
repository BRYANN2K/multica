// The Diffs tab: read everything a branch, a commit or the working copy
// changes as one continuous page, and leave notes on it.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderGit2, GitBranch } from "@multica/ui/icons";
import { Spinner } from "@multica/ui/components/ui/spinner";
import type { ForkGitRefsResult, ForkProjectEntry, ForkReviewScope } from "@shared/fork-workbench";
import { Message } from "../shared/message";
import { changesOptions, forkKeys, initialScopeOptions, isLive, refsOptions } from "../shared/queries";
import { SourcePicker } from "../shared/source-picker";
import { useSource } from "../shared/use-source";
import { ChangesView } from "./changes-view";
import { NotesPopover } from "./notes-popover";
import { describeScope } from "./review-model";
import { useReviewStore } from "./review-store";
import { ScopeBar, ScopeSuggestions } from "./scope-bar";

export function DiffsPage() {
  const { source, loading } = useSource();
  const refs = useQuery(refsOptions(source?.isGitRepo ? source.path : ""));

  let body = (
    <div className="flex flex-1 items-center justify-center">
      <Spinner className="size-4 text-muted-foreground" />
    </div>
  );
  if (!loading && !source) {
    body = (
      <Message icon={FolderGit2} title="No folder for this project yet">
        Pick a folder above, or attach a repository to the project.
      </Message>
    );
  } else if (source && !source.isGitRepo) {
    body = (
      <Message icon={GitBranch} title="Not a git repository">
        {source.path}
      </Message>
    );
  } else if (refs.data && !refs.data.ok) {
    body = (
      <Message icon={GitBranch} title="This repository could not be read">
        {refs.data.error}
      </Message>
    );
  } else if (source && refs.data) {
    return <Review key={source.path} source={source} refs={refs.data} />;
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center border-b px-3">
        <SourcePicker />
      </div>
      {body}
    </div>
  );
}

function Review({ source, refs }: { source: ForkProjectEntry; refs: ForkGitRefsResult }) {
  const root = source.path;
  const client = useQueryClient();
  const initial = useQuery(initialScopeOptions(root, refs));
  const chosen = useReviewStore((state) => state.scopes[root]);
  const scope = chosen ?? initial.data ?? null;
  const ignoreWhitespace = useReviewStore((state) => state.ignoreWhitespace);
  const { setScope } = useReviewStore.getState();
  const changes = useQuery(changesOptions(root, scope, ignoreWhitespace));
  const change = (next: ForkReviewScope) => setScope(root, next);

  return (
    <ChangesView
      review={root}
      root={root}
      bare={refs.isBare}
      scope={scope}
      changes={changes.data}
      error={changes.data && !changes.data.ok ? changes.data.error : changes.error?.message}
      refreshing={changes.isFetching && !(scope && isLive(scope))}
      onRefresh={() => void client.invalidateQueries({ queryKey: forkKeys.repo(root) })}
      toolbar={() => (
        <>
          <SourcePicker />
          {scope ? <ScopeBar root={root} refs={refs} scope={scope} onChange={change} /> : null}
        </>
      )}
      tools={(reveal) => (
        <NotesPopover
          root={root}
          title={`Review of ${refs.currentBranch || source.name}`}
          worktreeTask={source.worktreeTask}
          onJump={(note) => reveal(note.path)}
        />
      )}
      empty={
        scope ? (
          <Message
            icon={GitBranch}
            title="Nothing changed here"
            action={<ScopeSuggestions refs={refs} scope={scope} onChange={change} />}
          >
            {`Compared: ${describeScope(scope)}.`}
          </Message>
        ) : null
      }
    />
  );
}
