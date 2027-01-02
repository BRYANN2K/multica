/** The view of each kind. A new kind is listed in `core/factory/step-view` and drawn here. */

import type { ComponentType } from "react";
import type { StepView } from "@multica/core/factory/step-view";
import { CanvasView } from "./canvas-view";
import { ChangesView } from "./changes-view";
import { CriteriaView } from "./criteria-view";
import { DocumentView } from "./document-view";
import { PreviewView } from "./preview-view";
import { ReleaseView } from "./release-view";
import { ReviewView } from "./review-view";
import { DossierView } from "../../dossier/dossier-view";
import type { TaskViewProps } from "./types";

export const TASK_VIEWS: Record<StepView, { View: ComponentType<TaskViewProps>; guests: boolean }> = {
  document: { View: DocumentView, guests: true },
  dossier: { View: DossierView, guests: true },
  criteria: { View: CriteriaView, guests: true },
  // Runs, code, environments and live design canvases are not shown to guests.
  changes: { View: ChangesView, guests: false },
  preview: { View: PreviewView, guests: false },
  review: { View: ReviewView, guests: false },
  release: { View: ReleaseView, guests: false },
  canvas: { View: CanvasView, guests: false },
};
