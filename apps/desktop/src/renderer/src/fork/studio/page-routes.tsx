// The pages of the Studio frame that stand at an address the app already had.
// Elsewhere, and where the page needs what the address does not say, the page as it was.

import { useNavigation } from "@multica/views/navigation";
import { FactoryPage } from "@multica/views/factory";
import { PipelinePage } from "@multica/views/window/pipeline";
import { StudioIssues } from "../tracker/studio-issues";
import { TrackerPage } from "../tracker/tracker-page";
import { pipelineOf } from "./addresses";
import { useStudioFrame } from "./routes";

/** `/factory?project={id}`: the pipeline of that project. */
export function PipelineRoute() {
  const studio = useStudioFrame();
  const projectId = pipelineOf(useNavigation().searchParams);
  return studio && projectId ? <PipelinePage projectId={projectId} /> : <FactoryPage />;
}

/** `/tracker` */
export function TrackerRoute() {
  return useStudioFrame() ? <StudioIssues /> : <TrackerPage />;
}
