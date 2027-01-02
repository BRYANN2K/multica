// What the shell mounts. One entry point keeps the fork's footprint in the
// layout small, and lets layout tests leave the workbench out in one line.

export { BrowserHost } from "./browser/browser-host";
export { DesignCanvasHost, DesignCanvasProvider, DesignCanvasSurface } from "./design-canvas";
export { FilesPanel } from "./files/files-panel";
export { IssueCodeHost } from "./review/issue-code";
export { WorkbenchControls } from "./workbench-controls";
export { PlanBridge } from "./plan-bridge";
export { WorkbenchSync } from "./workbench-sync";
