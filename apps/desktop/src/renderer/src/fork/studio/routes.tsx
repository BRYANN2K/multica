// Where a task and a studio open in the Studio frame. Everywhere else, and for
// a task in no studio, these addresses lead to the pages they always did.

import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { defaultTask } from "@multica/core/factory/task-steps";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectListOptions } from "@multica/core/projects/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { useWindowStore } from "@multica/core/window";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { Layers } from "@multica/ui/icons";
import { PrepareVersionButton } from "@multica/views/delivery";
import { StudioStart } from "@multica/views/dossier";
import { StudioMap } from "@multica/views/factory";
import { useT } from "@multica/views/i18n";
import { parseCommentHighlightHash, useCanonicalIssueUrl } from "@multica/views/issues/components";
import { useNavigation } from "@multica/views/navigation";
import { StudioTaskHeader, TaskMapSwitch, useTaskStudio, type TaskStudio } from "@multica/views/window/studio-task";
import { useStudioStrip } from "@multica/views/window/task-frame";
import { IssueDetailPage } from "@/pages/issue-detail-page";
import { ProjectFactoryPage } from "@/pages/project-factory-page";
import { Message } from "../shared/message";
import { useFramed } from "../window/frame";
import { asksFactory, asksOwnMap, asksTaskPage, mapHref, startHref, startOf, studioHref, taskHref } from "./addresses";
import { useStudioPage } from "./store";
import { StudioPage } from "./studio-page";

export function useStudioFrame(): boolean {
  const studio = useWindowStore((state) => state.frame === "studio");
  return useFramed() && studio;
}

function Loading() {
  return (
    <div role="status" className="flex h-full flex-1 items-center justify-center">
      <Spinner className="size-4 text-muted-foreground" />
    </div>
  );
}

/** `/issues/{KEY}` */
export function TaskRoute() {
  const { id = "" } = useParams<{ id: string }>();
  const studio = useStudioFrame();
  const { searchParams } = useNavigation();
  return studio && id && !asksTaskPage(searchParams) ? <TaskInStudio routeId={id} /> : <IssueDetailPage />;
}

type InStudio = Extract<TaskStudio, { state: "studio" }>;

function TaskInStudio({ routeId }: { routeId: string }) {
  const at = useTaskStudio(routeId);
  const { hash } = useNavigation();
  const found = at.state === "studio" ? at : null;
  useCanonicalIssueUrl(routeId, found?.issue.identifier, hash);
  // The studio stays as it was while the next task is read: nothing flashes, nothing closes.
  const [kept, setKept] = useState<InStudio | null>(null);
  if (found && (found.issue !== kept?.issue || found.workflowId !== kept.workflowId)) setKept(found);
  if (at.state === "none") return <IssueDetailPage />;
  const shown = found ?? kept;
  if (!shown) return <Loading />;
  return (
    <StudioPage
      issue={shown.issue}
      projectId={shown.projectId}
      workflowId={shown.workflowId}
      highlightCommentId={found && routeId === found.issue.identifier ? parseCommentHighlightHash(hash) : undefined}
    />
  );
}

/** `/projects/{id}/factory` */
export function StudioRoute() {
  const { id = "" } = useParams<{ id: string }>();
  const studio = useStudioFrame();
  const { searchParams } = useNavigation();
  const wanted = searchParams.get("factory");
  return studio && id && wanted ? <NamedStudio projectId={id} workflowId={wanted} map={asksFactory(searchParams)} /> : <ProjectFactoryPage />;
}

function NamedStudio({ projectId, workflowId, map }: { projectId: string; workflowId: string; map: boolean }) {
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push, searchParams } = useNavigation();
  const projects = useQuery(projectListOptions(wsId));
  const piped = !!projects.data?.find((project) => project.id === projectId)?.pipeline_workflow_id;
  const pipeline = useQuery({ ...projectPipelineOptions(wsId, projectId), enabled: piped });
  const isStudio = !!pipeline.data?.studios.some((studio) => studio.workflow_id === workflowId);
  const hand = searchParams.get("hand");
  const start = startOf(searchParams);

  // A studio being added or edited is the factory's business, whatever is known of it.
  if (!map && (projects.isPending || (piped && pipeline.isPending))) return <Loading />;
  if (!isStudio) return <ProjectFactoryPage />;
  const toTask = () => push(hand ? taskHref(paths, hand) : studioHref(paths, projectId, workflowId));
  if (start !== undefined) return <Start key={`${workflowId}:${start}`} projectId={projectId} workflowId={workflowId} startKey={start} />;
  if (asksOwnMap(searchParams)) return <OwnMap projectId={projectId} workflowId={workflowId} hand={hand} onBack={toTask} />;
  if (map) return <ProjectFactoryPage lead={<TaskMapSwitch mode="map" onMode={toTask} />} />;
  return <StudioEntry key={`${projectId}:${workflowId}`} projectId={projectId} workflowId={workflowId} />;
}

/** For as long as it is shown, the page has the whole width. */
function useBare() {
  const setBare = useStudioPage((state) => state.setBare);
  useLayoutEffect(() => {
    setBare(true);
    return () => setBare(false);
  }, [setBare]);
}

function OwnMap({ projectId, workflowId, hand, onBack }: { projectId: string; workflowId: string; hand: string | null; onBack: () => void }) {
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  useBare();
  return (
    <StudioMap
      projectId={projectId}
      workflowId={workflowId}
      lead={<TaskMapSwitch mode="map" onMode={onBack} />}
      onStart={(studio, key) => push(startHref(paths, projectId, studio, key))}
      onEdit={() => push(`${mapHref(paths, projectId, workflowId, hand ?? undefined)}&edit=1`)}
      onTask={(identifier) => push(taskHref(paths, identifier))}
    />
  );
}

/** A new task of the studio: its message on the left, its ways to begin on the right. */
function Start({ projectId, workflowId, startKey }: { projectId: string; workflowId: string; startKey: string | null }) {
  const { t } = useT("window");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  useBare();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <StudioTaskHeader
        switcher={<TaskMapSwitch mode="task" onMode={() => push(mapHref(paths, projectId, workflowId))} />}
        title={t(($) => $.task.new_task)}
        actions={<PrepareVersionButton projectId={projectId} workflowId={workflowId} />}
      />
      <StudioStart
        workflowId={workflowId}
        projectId={projectId}
        startKey={startKey}
        onCreated={(issue) => push(taskHref(paths, issue.identifier))}
      />
    </div>
  );
}

/** A studio asked for without a task: it takes one in hand, or says there is none. */
function StudioEntry({ projectId, workflowId }: { projectId: string; workflowId: string }) {
  const { t } = useT("window");
  const { t: tFactory } = useT("factory");
  const guest = useIsGuest(useWorkspaceId());
  const paths = useWorkspacePaths();
  const { push, replace } = useNavigation();
  const strip = useStudioStrip(projectId, workflowId);
  const task = strip.tasks ? defaultTask(strip.tasks) : null;
  const identifier = task?.identifier;
  const href = identifier ? taskHref(paths, identifier) : null;
  useEffect(() => {
    // In the place of this address, so that Back does not come back to be sent on again.
    if (href) replace(href);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `replace` is rebuilt with each address
  }, [href]);

  let body: ReactNode = <Loading />;
  if (strip.isError) {
    body = (
      <Message
        icon={Layers}
        title={tFactory(($) => $.strip.load_failed)}
        action={
          <Button variant="outline" size="xs" onClick={strip.refetch}>
            {tFactory(($) => $.map.retry)}
          </Button>
        }
      />
    );
  } else if (strip.tasks?.length === 0) {
    if (!guest) return <Start projectId={projectId} workflowId={workflowId} startKey={null} />;
    body = (
      <Message icon={Layers} title={t(($) => $.task.empty_title)}>
        {t(($) => $.task.empty_hint)}
      </Message>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <StudioTaskHeader
        switcher={<TaskMapSwitch mode="task" onMode={() => push(mapHref(paths, projectId, workflowId))} />}
        actions={<PrepareVersionButton projectId={projectId} workflowId={workflowId} />}
      />
      {body}
    </div>
  );
}
