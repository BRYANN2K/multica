// The tools of the task in hand, each in the place of the step's view: its
// changes, its folder, its page and its terminal.

import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueEnvironmentsOptions } from "@multica/core/issues/queries";
import type { Issue } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { Columns2, FileSearch, FolderGit2, GitBranch, SquareTerminal, X } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import { useWindowHost } from "@multica/views/window";
import { ChangesView, RunOutput, useTaskRun } from "@multica/views/window/task-view";
import { splitTabUrl, useActiveGroup, type Tab } from "@/stores/tab-store";
import type { ForkProjectEntry } from "@shared/fork-workbench";
import { FilesInPlace } from "../files/file-tree";
import { FileScreen } from "../files/file-page";
import { PanelBody } from "../files/files-panel";
import { Review } from "../review/diffs-page";
import { Message } from "../shared/message";
import { openBrowser, openTerminal } from "../shared/open-tab";
import { allSourcesOptions, issueWorkOptions, refsOptions } from "../shared/queries";
import { useSource } from "../shared/use-source";
import { TerminalMenu } from "../terminal/terminal-menu";
import { TerminalScreen } from "../terminal/terminal-page";
import { ToolTab } from "../window/beside-button";
import { closeBeside, useBesideTab } from "../window/frame";
import { taskToolId, useStudioPage } from "./store";

/** The tab behind that holds a tool of a task. */
function useToolTab(page: "terminal" | "browser", issueId: string): Tab | undefined {
  const path = `/${page}/${taskToolId(issueId)}`;
  return useActiveGroup()?.tabs.find((tab) => splitTabUrl(tab.url).pathname.endsWith(path));
}

/** Where the work of a task is on this computer; undefined while it is looked for. */
function useTaskFolder(identifier: string): { root: string; branch: string } | null | undefined {
  const { data, isError } = useQuery(issueWorkOptions(identifier));
  if (isError) return null;
  return data && (data[0] ?? null);
}

/** The same folder as a source that can be read, once both are known. */
function useTaskSource(identifier: string) {
  const folder = useTaskFolder(identifier);
  const all = useQuery({ ...allSourcesOptions(), enabled: !!folder });
  return {
    pending: folder === undefined || (!!folder && all.isPending),
    branch: folder?.branch,
    source: (folder && all.data?.find((entry) => entry.path === folder.root)) ?? null,
  };
}

function Waiting({ children }: { children?: string }) {
  return (
    <div role="status" className="flex min-h-0 flex-1 items-center justify-center gap-2 text-label text-muted-foreground">
      <Spinner className="size-4" />
      {children}
    </div>
  );
}

/** Said in the place of a tool the person moved beside. */
function Beside() {
  const { t } = useT("window");
  return (
    <Message
      icon={Columns2}
      title={t(($) => $.tool.shown_beside)}
      action={
        <Button variant="outline" size="xs" onClick={closeBeside}>
          {t(($) => $.tool.bring_back)}
        </Button>
      }
    />
  );
}

function ToolHeader({ issue, title, branch, children }: { issue: Issue; title: string; branch?: string; children?: ReactNode }) {
  const { t } = useT("window");
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
      <span className="shrink-0 text-label font-medium">{title}</span>
      <span className="shrink-0 font-mono text-caption text-muted-foreground">{issue.identifier}</span>
      {branch ? (
        <span className="flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
          <GitBranch aria-hidden className="size-3 shrink-0" />
          <span className="truncate font-mono" title={branch}>
            {t(($) => $.tool.branch, { branch })}
          </span>
        </span>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-1">{children}</div>
    </header>
  );
}

function Close() {
  const { t } = useT("window");
  const show = useStudioPage((state) => state.show);
  return (
    <IconButton size="icon-xs" label={t(($) => $.tool.close)} onClick={() => show("view")}>
      <X />
    </IconButton>
  );
}

/** The folder's own changes: work that is not in a pull request yet is only there. */
function FolderChanges({ source }: { source: ForkProjectEntry }) {
  const { t } = useT("workbench");
  const refs = useQuery(refsOptions(source.path));
  if (refs.data?.ok) return <div className="min-h-0 flex-1"><Review key={source.path} source={source} refs={refs.data} fixed /></div>;
  if (!refs.data && !refs.isError) return <Waiting />;
  return (
    <Message icon={GitBranch} title={t(($) => $.diffs.repo_error)}>
      {refs.data?.error}
    </Message>
  );
}

export function ChangesTool({ issue, branch, pull }: { issue: Issue; branch: string | undefined; pull: "pending" | "none" | "open" }) {
  const { t } = useT("window");
  const host = useWindowHost();
  const own = useTaskSource(issue.identifier);
  let body = <ChangesView key={issue.id} issue={issue} stepName="" readOnly guest={false} onOpenSheet={() => useStudioPage.getState().show("sheet")} />;
  if (pull === "pending" || (pull === "none" && own.pending)) body = <Waiting />;
  else if (pull === "none" && own.source?.isGitRepo) body = <FolderChanges source={own.source} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ToolHeader issue={issue} title={t(($) => $.rail.changes)} branch={branch}>
        <IconButton
          size="icon-xs"
          label={t(($) => $.beside.put)}
          onClick={() => {
            host?.open({ kind: "review", issueId: issue.id }, { beside: true });
            useStudioPage.getState().show("view");
          }}
        >
          <Columns2 />
        </IconButton>
        <Close />
      </ToolHeader>
      {body}
    </div>
  );
}

export function FilesTool({ issue }: { issue: Issue }) {
  const { t } = useT("window");
  const own = useTaskSource(issue.identifier);
  const project = useSource();
  // The task has no folder here: its project's is read instead.
  const source = own.source ?? project.source;
  const file = useStudioPage((state) => state.files[issue.id]) ?? null;
  const readFile = useStudioPage((state) => state.readFile);
  const place = useMemo(
    () => ({ file, read: (next: NonNullable<typeof file>) => readFile(issue.id, next) }),
    [file, readFile, issue.id],
  );
  const params = useMemo(() => {
    const query = new URLSearchParams();
    if (!file) return query;
    query.set("root", file.root);
    query.set("path", file.path);
    if (file.ref) query.set("ref", file.ref);
    if (file.line) query.set("line", String(file.line));
    return query;
  }, [file]);

  if (own.pending || (!source && project.loading)) {
    return <Waiting>{t(($) => $.tool.finding_folder, { id: issue.identifier })}</Waiting>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ToolHeader issue={issue} title={t(($) => $.rail.files)} branch={own.source ? own.branch : (source?.branch ?? undefined)}>
        <Close />
      </ToolHeader>
      {source ? (
        <FilesInPlace.Provider value={place}>
          <div className="@container/files flex min-h-0 flex-1">
            <div className="flex w-72 shrink-0 flex-col border-r @max-2xl/files:w-60">
              <PanelBody key={source.path} source={source} />
            </div>
            <div className="min-w-0 flex-1">
              {file && file.root === source.path ? <FileScreen params={params} /> : <Message icon={FileSearch} title={t(($) => $.tool.pick_file)} />}
            </div>
          </div>
        </FilesInPlace.Provider>
      ) : (
        <Message icon={FolderGit2} title={t(($) => $.tool.no_files)} />
      )}
    </div>
  );
}

/** What the run says, when the folder is on another computer. */
function RunBelow({ issueId }: { issueId: string }) {
  const { task } = useTaskRun(issueId, null);
  return task ? (
    <div className="flex h-1/2 shrink-0 flex-col [&>section]:flex-1">
      <RunOutput key={task.id} task={task} />
    </div>
  ) : null;
}

export function TerminalTool({ issue, projectId }: { issue: Issue; projectId: string }) {
  const { t } = useT("window");
  const folder = useTaskFolder(issue.identifier);
  const tab = useToolTab("terminal", issue.id);
  const beside = useBesideTab();
  const root = folder?.root;
  useEffect(() => {
    if (tab || !root) return;
    openTerminal({ targetId: "local", title: issue.identifier, cwd: root }, taskToolId(issue.id), { background: true, projectId });
  }, [tab, root, issue.id, issue.identifier, projectId]);
  const query = tab ? splitTabUrl(tab.url).suffix : "";
  const params = useMemo(() => new URLSearchParams(query), [query]);

  if (tab) {
    if (beside?.id === tab.id) return <Beside />;
    return (
      <div className="min-h-0 flex-1">
        <ToolTab.Provider value={tab.id}>
          <TerminalScreen termId={taskToolId(issue.id)} params={params} />
        </ToolTab.Provider>
      </div>
    );
  }
  if (folder !== null) return <Waiting>{t(($) => $.tool.finding_folder, { id: issue.identifier })}</Waiting>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ToolHeader issue={issue} title={t(($) => $.rail.terminal)}>
        <TerminalMenu />
        <Close />
      </ToolHeader>
      <Message icon={SquareTerminal} title={t(($) => $.tool.no_folder, { id: issue.identifier })}>
        {t(($) => $.tool.no_folder_hint)}
      </Message>
      <RunBelow issueId={issue.id} />
    </div>
  );
}

const PAGE = /^https?:\/\//i;

export function BrowserTool({ issue, projectId }: { issue: Issue; projectId: string }) {
  const wsId = useWorkspaceId();
  const tab = useToolTab("browser", issue.id);
  const beside = useBesideTab();
  const environments = useQuery({ ...issueEnvironmentsOptions(wsId, issue.id), enabled: !tab });
  // The newest environment that answers on a web address; without one, what runs here.
  const url = environments.data?.environments
    .filter((env) => env.state === "running" && env.kind !== "app" && PAGE.test(env.url))
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]?.url;
  const settled = !environments.isPending;
  useEffect(() => {
    if (tab || !settled) return;
    openBrowser(url ?? "", taskToolId(issue.id), "", { background: true, projectId });
  }, [tab, settled, url, issue.id, projectId]);

  const place = useRef<HTMLDivElement>(null);
  const shown = !!tab && beside?.id !== tab.id;
  useLayoutEffect(() => {
    const element = place.current;
    if (!shown || !element) return;
    const { setSlot } = useStudioPage.getState();
    setSlot({ browserId: taskToolId(issue.id), issueId: issue.id, element });
    return () => setSlot(null);
  }, [shown, issue.id]);

  if (!tab) return <Waiting />;
  if (!shown) return <Beside />;
  return <div ref={place} data-pane-body="studio" className="min-h-0 flex-1" />;
}
