// The Diffs tab: read everything a branch, a commit or the working copy
// changes as one continuous page, and leave notes on it.

import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderGit2, GitBranch } from "@multica/ui/icons";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "@multica/views/i18n";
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

export function DiffsPage({ aside }: { aside?: ReactNode } = {}) {
  const { t } = useT("workbench");
  const { source, loading } = useSource();
  const refs = useQuery(refsOptions(source?.isGitRepo ? source.path : ""));

  let body = (
    <div className="flex flex-1 items-center justify-center">
      <Spinner className="size-4 text-muted-foreground" />
    </div>
  );
  if (!loading && !source) {
    body = (
      <Message icon={FolderGit2} title={t(($) => $.diffs.no_folder)}>
        {t(($) => $.diffs.no_folder_hint)}
      </Message>
    );
  } else if (source && !source.isGitRepo) {
    body = (
      <Message icon={GitBranch} title={t(($) => $.diffs.not_git)}>
        {source.path}
      </Message>
    );
  } else if (refs.data && !refs.data.ok) {
    body = (
      <Message icon={GitBranch} title={t(($) => $.diffs.repo_error)}>
        {refs.data.error}
      </Message>
    );
  } else if (source && refs.data) {
    return <Review key={source.path} source={source} refs={refs.data} aside={aside} />;
  }
  return (
    <div className="@container/beside h-full min-h-0">
      <div className="flex h-full min-h-0 @max-2xl/beside:flex-col">
        {aside ? (
          <aside className="flex w-[280px] shrink-0 flex-col border-r max-[1100px]:hidden @max-2xl/review:hidden [&>nav]:max-h-none [&>nav]:flex-1 [&>nav]:border-b-0 @max-2xl/beside:max-h-[45%] @max-2xl/beside:w-full @max-2xl/beside:border-r-0 @max-2xl/beside:border-b">{aside}</aside>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex h-11 shrink-0 items-center border-b px-3">
            <SourcePicker />
          </div>
          {body}
        </div>
      </div>
    </div>
  );
}

/** What changed in one folder. `fixed` keeps to that folder: no other can be picked. */
export function Review({ source, refs, aside, fixed = false }: { source: ForkProjectEntry; refs: ForkGitRefsResult; aside?: ReactNode; fixed?: boolean }) {
  const { t } = useT("workbench");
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
      aside={aside}
      changes={changes.data}
      error={changes.data && !changes.data.ok ? changes.data.error : changes.error?.message}
      refreshing={changes.isFetching && !(scope && isLive(scope))}
      onRefresh={() => void client.invalidateQueries({ queryKey: forkKeys.repo(root) })}
      toolbar={() => (
        <>
          {fixed ? null : <SourcePicker />}
          {scope ? <ScopeBar root={root} refs={refs} scope={scope} onChange={change} /> : null}
        </>
      )}
      tools={(reveal) => (
        <NotesPopover
          root={root}
          title={t(($) => $.review.title_of, { what: refs.currentBranch || source.name })}
          worktreeTask={source.worktreeTask}
          onJump={(note) => reveal(note.path)}
        />
      )}
      empty={
        scope ? (
          <Message
            icon={GitBranch}
            title={t(($) => $.review.nothing_changed)}
            action={<ScopeSuggestions refs={refs} scope={scope} onChange={change} />}
          >
            {t(($) => $.scope.compared, { what: describeScope(scope, t) })}
          </Message>
        ) : null
      }
    />
  );
}
