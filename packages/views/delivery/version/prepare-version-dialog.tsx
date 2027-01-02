"use client";

/**
 * Preparing a version: the road it takes, the tasks the engine finds waiting on
 * it and what is not settled in them, then one button that makes one version
 * task. Nothing leaves from here.
 */

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { VersionOpenError } from "@multica/core/delivery/client";
import { usePrepareVersion } from "@multica/core/delivery/mutations";
import { projectVersionsOptions } from "@multica/core/delivery/queries";
import { advisedRoad, roadName, type ReleaseRoad } from "@multica/core/delivery/roads";
import type { VersionRepository } from "@multica/core/delivery/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { FactorySelect } from "../../factory/select";
import { useT } from "../../i18n";
import { useNavigation } from "../../navigation";
import { ChoiceList } from "../choice-list";
import { Failure, LinkedTask, Refused, useStillOpen, Waiting } from "../parts";
import { openRoads } from "../open";
import { TaskRiskList } from "./task-risks";

export interface PrepareVersionDialogProps {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}

export function PrepareVersionDialog({ projectId, open, onOpenChange, onOpenChangeComplete }: PrepareVersionDialogProps) {
  const { t } = useT("delivery");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(($) => $.version.prepare)}</DialogTitle>
          <DialogDescription>{t(($) => $.version.prepare_lead)}</DialogDescription>
        </DialogHeader>
        <PrepareBody key={projectId} projectId={projectId} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PrepareBody({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const query = useQuery(projectVersionsOptions(wsId, projectId));
  const [chosenRepo, setRepo] = useState("");
  const settings = (
    <Button
      onClick={() => {
        onClose();
        // Once this one is gone, so that the two do not fight for the screen.
        queueMicrotask(() => openRoads(projectId));
      }}
    >
      {t(($) => $.version.set_roads)}
    </Button>
  );

  if (query.isPending) return <Waiting />;
  if (query.isError) {
    return (
      <Refused onClose={onClose} action={<Button onClick={() => void query.refetch()}>{t(($) => $.retry)}</Button>}>
        {t(($) => $.version.unreadable)}
      </Refused>
    );
  }
  if (!query.data.supported) return <Refused onClose={onClose}>{t(($) => $.version.unsupported)}</Refused>;
  if (guest) return <Refused onClose={onClose}>{t(($) => $.version.guest)}</Refused>;
  const repos = query.data.repositories.filter((r) => r.roads.length > 0);
  if (repos.length === 0) {
    return (
      <Refused onClose={onClose} action={settings}>
        {t(($) => $.version.no_roads)}
      </Refused>
    );
  }
  const repo = repos.find((r) => r.repository === chosenRepo) ?? repos.find((r) => r.waiting.some((w) => w.pull_requests.length > 0)) ?? repos[0]!;
  return (
    <>
      {repos.length > 1 && (
        <FactorySelect
          className="w-full"
          label={t(($) => $.version.repository)}
          value={repo.repository}
          onChange={setRepo}
          options={repos.map((r) => ({ value: r.repository, label: r.repository }))}
        />
      )}
      <Prepare key={repo.repository} projectId={projectId} repo={repo} onClose={onClose} settings={settings} />
    </>
  );
}

/** The advised road first, the others as they are written. */
const ordered = (roads: readonly ReleaseRoad[]) => {
  const first = advisedRoad(roads);
  return first ? [first, ...roads.filter((r) => r !== first)] : [...roads];
};

function Prepare({
  projectId,
  repo,
  onClose,
  settings,
}: {
  projectId: string;
  repo: VersionRepository;
  onClose: () => void;
  settings: React.ReactNode;
}) {
  const { t } = useT("delivery");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const prepare = usePrepareVersion(projectId);
  const sending = useRef(false);
  const stillOpen = useStillOpen();
  const [chosen, setRoad] = useState<string | null>(null);
  const roads = ordered(repo.roads);
  const advised = advisedRoad(repo.roads);
  const road = roads.find((r) => r.key === chosen) ?? advised ?? undefined;
  const waiting = repo.waiting.find((w) => w.road_key === road?.key);
  const open = (prepare.error instanceof VersionOpenError ? prepare.error.version : null) ?? repo.open_version;
  // The same road gives back the open version; another one is refused while it is open.
  const blocked = !!open && open.road.key !== road?.key;
  const nothing = !open && !!waiting && waiting.pull_requests.length === 0;

  const submit = () => {
    // One already open on this road is only looked at.
    if (open && !blocked && open.issue) {
      onClose();
      push(paths.issueDetail(issueRouteRef(open.issue)));
      return;
    }
    if (!road || blocked || nothing || sending.current || prepare.isPending) return;
    sending.current = true;
    prepare
      .mutateAsync({ repository: repo.repository, road_key: road.key })
      .then(
        (result) => {
          const id = result.issue.identifier;
          toast.success(result.created ? t(($) => $.version.prepared, { id }) : t(($) => $.version.already_open, { id }));
          // Whoever closed the dialog meanwhile is told, not taken elsewhere.
          if (!stillOpen.current) return;
          onClose();
          push(paths.issueDetail(issueRouteRef(result.issue)));
        },
        () => void (stillOpen.current || toast.error(t(($) => $.version.failed))),
      )
      .finally(() => (sending.current = false));
  };

  const route = (r: ReleaseRoad) =>
    r.branches.map((b) => (b.optional ? t(($) => $.version.optional_branch, { branch: b.branch }) : b.branch)).join(" → ");

  return (
    <>
      <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1">
        <ChoiceList
          label={t(($) => $.version.road)}
          value={road?.key ?? ""}
          disabled={prepare.isPending}
          onChange={setRoad}
          choices={roads.map((r) => ({
            value: r.key,
            title: roadName(r),
            hint: route(r),
            tag: r === advised && roads.length > 1 ? t(($) => $.version.advised) : undefined,
          }))}
        />
        {open && (
          <div className="flex flex-col gap-1.5">
            <p role="status" className="text-label text-muted-foreground">
              {t(($) => $.version.open_exists, { road: roadName(open.road) })}
            </p>
            {open.issue && <LinkedTask task={open.issue} onOpen={onClose} />}
          </div>
        )}
        {!open && road && waiting && (
          <section aria-label={t(($) => $.version.takes)} className="flex flex-col gap-2 rounded-card border p-3">
            <h3 className="flex min-w-0 items-baseline gap-2 text-label font-semibold">
              <span className="min-w-0 truncate">{t(($) => $.version.takes)}</span>
              <span className="ml-auto shrink-0 text-caption font-normal text-muted-foreground tabular-nums">
                {t(($) => $.version.task_count, { count: waiting.tasks.length })}
              </span>
            </h3>
            {nothing ? (
              <p className="text-label text-muted-foreground">{t(($) => $.version.nothing, { branch: waiting.from })}</p>
            ) : (
              <>
                {waiting.tasks.length > 0 && <TaskRiskList tasks={waiting.tasks} onOpen={onClose} className="max-h-64 overflow-y-auto" />}
                <p className="text-caption text-muted-foreground">
                  {t(($) => $.version.pull_count, { count: waiting.pull_requests.length, branch: waiting.from })}
                  {waiting.reverted.length > 0 && ` ${t(($) => $.version.reverted_count, { count: waiting.reverted.length })}`}
                </p>
              </>
            )}
          </section>
        )}
        {prepare.isError && !(prepare.error instanceof VersionOpenError) && (
          <Failure error={prepare.error}>{t(($) => $.version.failed)}</Failure>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t(($) => $.cancel)}
        </Button>
        {nothing ? (
          settings
        ) : (
          <Button autoFocus disabled={!road || blocked || prepare.isPending} onClick={submit}>
            {road ? (open ? t(($) => $.version.open) : t(($) => $.version.confirm)) : t(($) => $.version.choose_road)}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
