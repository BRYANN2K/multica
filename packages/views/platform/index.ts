export { useImmersiveMode } from "./use-immersive-mode";
export { useDesktopUnreadBadge } from "./use-desktop-unread-badge";
export { DragStrip } from "./drag-strip";
export {
  WindowTitleBarProvider,
  useWindowTitleBar,
  WINDOW_TITLE_BAR_CLASS,
  windowTitleBarStyle,
  type WindowTitleBar,
} from "./window-title-bar";
export { openExternal } from "./open-external";
export {
  isOpenLocalFileSupported,
  listLocalFileOpeners,
  openLocalFile,
  pickEffectiveOpener,
  resolveLocalFileCandidate,
  resolveLocalFiles,
  type ListLocalFileOpenersResult,
  type LocalFileHostPlatform,
  type LocalFileOpener,
  type LocalFileOpenerId,
  type OpenLocalFileResult,
} from "./open-local-file";
export {
  useExistingLocalFilePaths,
  useLocalFileOpeners,
  useOpenLocalFileAction,
} from "./use-open-local-file";
export {
  isDesktopShell,
  pickDirectory,
  validateLocalDirectory,
  type PickDirectoryResult,
  type ValidateLocalDirectoryResult,
} from "./local-directory";
export {
  hasDirectGithubStarBridge,
  checkDirectGithubStar,
  starDirectGithubRepo,
  useGithubStarLocalStore,
  type DirectGithubStarGrant,
  type DirectGithubStarProbeResult,
  type GithubStarStatus,
} from "./github-star";
export {
  themeFolderAPI,
  type ThemeFolderAPI,
  type ThemeFolderFile,
  type ThemeFolderSnapshot,
  type ThemeFolderWriteResult,
} from "./theme-folder";
export {
  localVoiceAPI,
  type LocalVoiceAPI,
} from "./local-voice";
export {
  useLocalDaemonStatus,
  type LocalDaemonStatus,
} from "./use-local-daemon-status";
export {
  canFocusLocalEnvironments,
  focusLocalEnvironment,
  type FocusEnvironmentResult,
} from "./environment-focus";
export {
  ScrollRestorationProvider,
  useScrollRestorationAdapter,
  useRestoredScrollEntry,
  useRestoredScrollOffset,
  useRestoredScrollRef,
  useRestoredViewState,
  useViewStateWriter,
  type ExternalScrollSource,
  type ScrollRestorationAdapter,
  type ScrollRestorationEntry,
} from "./scroll-restoration";
export {
  IssueCodeProvider,
  type HostPageHandle,
  useIssueCode,
  type IssueCode,
  type IssueCodeSection,
  type IssueProofCode,
  type IssueRuns,
  type PullRequestCode,
  IssueTickets,
} from "./issue-code";
export { PageAnnotationsProvider, usePageAnnotations, type PageAnnotations } from "./page-annotations";
export {
  DesignCanvasHostProvider,
  useDesignCanvasHost,
  type DesignCanvasApproveRequest,
  type DesignCanvasApproveResult,
  type DesignCanvasErrorKind,
  type DesignCanvasFrameReadResult,
  type DesignCanvasFramesResult,
  type DesignCanvasHost,
  type DesignCanvasNameResult,
  type DesignCanvasSessionResult,
  type DesignCanvasSurfaceHandle,
  type DesignCanvasSurfaceProps,
  type DesignCanvasSurfaceState,
  type DesignCanvasThumbnailResult,
} from "./design-canvas";
