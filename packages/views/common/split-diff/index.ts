export {
  GitHubSplitDiff,
  useContainerSplitMode,
  useExpandedCollapseIds,
  useRenderedDiffItems,
  type DiffLineDecoration,
  type DiffLineSelection,
  type GitHubSplitMode,
} from "./github-split-diff";
export {
  collapseUnchangedRows,
  isChangeRow,
  splitDiffFromAddedFile,
  splitDiffFromTraceLines,
  type DiffViewItem,
  type SplitDiffCell,
  type SplitDiffRow,
} from "./split-diff-model";
export {
  diffLineSlots,
  diffRangeAnchor,
  findDiffRange,
  resolveDiffRange,
  type DiffLineRange,
  type DiffLineSide,
} from "./diff-line-selection";
export { DiffLayoutSwitch } from "./diff-controls";
export { DiffThreadRow } from "../task-transcript/diff-comment-thread";
export { highlightToLines, languageForPath } from "../task-transcript/diff-highlight";
