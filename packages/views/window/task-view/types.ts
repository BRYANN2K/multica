import type { Issue } from "@multica/core/types";

/** What every view of the centre takes. */
export interface TaskViewProps {
  issue: Issue;
  /** What this workspace calls the step the view is for. */
  stepName: string;
  /** Looked at after the fact, or by a guest: nothing is changed from here. */
  readOnly: boolean;
  /** A guest sees no runs, code or environments. */
  guest: boolean;
  /** The buttons that settle the task are shown above the view, not in it. */
  actionsElsewhere?: boolean;
  onOpenSheet: () => void;
  /** Whether the host gives the view its whole window; the choice exists only where the host can do it. */
  fullFrame?: boolean;
  onFullFrameChange?: (fullFrame: boolean) => void;
}
