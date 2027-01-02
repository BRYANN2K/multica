"use client";

/**
 * The live design canvas step view (`view: "canvas"`).
 *
 * Resolves the project's linked `design_canvas` resource (preferring one
 * assigned to the task's workflow, else the unassigned project canvas).
 * - No canvas linked: says so and leads to the project's existing setting.
 * - Invalid or non-HTTPS address outside localhost: plain wrong-address state
 *   leading to the project setting.
 * - Web app (no desktop surface): shows a clean link to open the canvas.
 * - Desktop app: mounts the isolated persistent `<webview>` slot (never
 *   reloaded on step/task/studio/view switch), updates live chat context, and
 *   offers the canvas toolbar + task actions.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  isAllowedCanvasOrigin,
  normalizeCanvasUrl,
  sanitizeCanvasText,
  selectProjectCanvas,
  type CanvasFrameSummary,
  type CanvasSelectionSnapshot,
} from "@multica/core/design-canvas";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectResourcesOptions } from "@multica/core/projects";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  ExternalLink,
  Maximize2,
  Minimize2,
  Palette,
  RotateCw,
  Scan,
} from "@multica/ui/icons";
import { useT } from "../../i18n";
import { useTaskWorkflow } from "../../issues/components/task-flow";
import { useNavigation } from "../../navigation";
import {
  useDesignCanvasHost,
  type DesignCanvasSurfaceHandle,
  type DesignCanvasSurfaceState,
} from "../../platform";
import { DesignCanvasDialog } from "../../projects/components/design-canvas-dialog";
import { CanvasTaskActions } from "./canvas-actions";
import { useTaskCanvasEntry, useTaskCanvasLiveStore } from "./canvas-live-context-store";
import { ViewEmpty, ViewFailed, ViewLoading } from "./shell";
import type { TaskViewProps } from "./types";
import { designCanvasKeys } from "./use-design-docs";

/** The address in two parts, so a narrow bar cuts the canvas and never the frame. */
function addressParts(url: string): { canvas: string; frame: string } {
  try {
    const parsed = new URL(url);
    const canvas = `${parsed.host}${parsed.pathname}`;
    const frame = parsed.searchParams.get("frame");
    return frame ? { canvas: `${canvas}?frame=`, frame } : { canvas: `${canvas}${parsed.search}`, frame: "" };
  } catch {
    return { canvas: url, frame: "" };
  }
}

export interface CanvasViewProps extends TaskViewProps {
  /** Optional explicit URL on the canvas origin to jump to (e.g. a specific frame). */
  targetUrl?: string;
}

export function CanvasView({
  issue,
  readOnly,
  guest,
  actionsElsewhere = false,
  targetUrl,
  fullFrame = false,
  onFullFrameChange,
}: CanvasViewProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const host = useDesignCanvasHost();
  const workflow = useTaskWorkflow(issue);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selection, setSelection] = useState<CanvasSelectionSnapshot | null>(null);
  const [surfaceState, setSurfaceState] = useState<DesignCanvasSurfaceState>({
    url: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
  });

  const surfaceRef = useRef<DesignCanvasSurfaceHandle>(null);
  const toolbarFocusRef = useRef<HTMLButtonElement>(null);
  const setStoredSelection = useTaskCanvasLiveStore((s) => s.setSelection);
  const clearStoredSelection = useTaskCanvasLiveStore((s) => s.clearIssue);

  const resourcesQuery = useQuery({
    ...projectResourcesOptions(wsId, issue.project_id ?? ""),
    enabled: Boolean(issue.project_id),
  });

  const resource = resourcesQuery.data
    ? selectProjectCanvas(resourcesQuery.data, workflow?.id)
    : null;
  const rawUrl = resource?.resource_ref.url ?? "";
  const normalizedUrl = rawUrl ? normalizeCanvasUrl(rawUrl) : null;
  const allowedOrigin = normalizedUrl ? isAllowedCanvasOrigin(normalizedUrl) : false;
  const validCanvasUrl = normalizedUrl && allowedOrigin ? normalizedUrl : null;

  useEffect(() => {
    if (!validCanvasUrl) clearStoredSelection(issue.id);
    return () => clearStoredSelection(issue.id);
  }, [issue.id, validCanvasUrl, clearStoredSelection]);

  const handleSelectionChange = useCallback(
    (next: CanvasSelectionSnapshot) => {
      setSelection(next);
      if (validCanvasUrl) {
        setStoredSelection(issue.id, validCanvasUrl, next);
      }
    },
    [issue.id, validCanvasUrl, setStoredSelection],
  );

  const queryClient = useQueryClient();
  const handleFrameUpdated = useCallback(
    (frame: CanvasFrameSummary) => {
      surfaceRef.current?.applyFrame(frame);
      if (validCanvasUrl) void queryClient.invalidateQueries({ queryKey: designCanvasKeys.canvas(validCanvasUrl) });
    },
    [queryClient, validCanvasUrl],
  );

  // Approved from the header: the canvas on screen must know the version it now has.
  const settled = useTaskCanvasEntry(issue.id)?.selection.frame ?? null;
  const shown = selection?.frame ?? null;
  useEffect(() => {
    if (actionsElsewhere && settled && shown && settled.id === shown.id && settled.updatedAt > shown.updatedAt) handleFrameUpdated(settled);
  }, [actionsElsewhere, settled, shown, handleFrameUpdated]);

  const gone = surfaceState.error === "offline" || surfaceState.error === "crashed";
  const setUnavailable = useTaskCanvasLiveStore((s) => s.setUnavailable);
  const entered = !!selection;
  useEffect(() => setUnavailable(issue.id, gone), [issue.id, gone, entered, setUnavailable]);

  const handleFocusOut = useCallback(() => {
    toolbarFocusRef.current?.focus();
  }, []);

  if (!issue.project_id) {
    return <ViewEmpty icon={Palette} title={t(($) => $.view.canvas.no_project)} />;
  }
  if (resourcesQuery.isPending) return <ViewLoading />;
  if (resourcesQuery.isError) return <ViewFailed onRetry={() => void resourcesQuery.refetch()} />;

  if (!resource) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <ViewEmpty
          icon={Palette}
          title={t(($) => $.view.canvas.none)}
          hint={t(($) => $.view.canvas.none_hint)}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {!readOnly && !guest && (
                <Button variant="outline" size="xs" onClick={() => setDialogOpen(true)}>
                  {t(($) => $.view.canvas.link)}
                </Button>
              )}
              <Button
                variant="ghost"
                size="xs"
                onClick={() => push(paths.projectDetail(issue.project_id!))}
              >
                {t(($) => $.view.canvas.open_setting)}
              </Button>
            </div>
          }
        />
        {!readOnly && !guest && (
          <DesignCanvasDialog
            projectId={issue.project_id}
            open={dialogOpen}
            onOpenChange={setDialogOpen}
          />
        )}
      </div>
    );
  }

  if (!validCanvasUrl) {
    const insecure = Boolean(normalizedUrl && !allowedOrigin);
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <ViewEmpty
          icon={CircleAlert}
          title={insecure ? t(($) => $.view.canvas.insecure_title) : t(($) => $.view.canvas.invalid_title)}
          hint={insecure ? t(($) => $.view.canvas.insecure_hint) : t(($) => $.view.canvas.invalid_hint)}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {!readOnly && !guest && (
                <Button variant="outline" size="xs" onClick={() => setDialogOpen(true)}>
                  {t(($) => $.view.canvas.edit_setting)}
                </Button>
              )}
              <Button
                variant="ghost"
                size="xs"
                onClick={() => push(paths.projectDetail(issue.project_id!))}
              >
                {t(($) => $.view.canvas.open_setting)}
              </Button>
            </div>
          }
        />
        {!readOnly && !guest && (
          <DesignCanvasDialog
            projectId={issue.project_id}
            resource={resource}
            open={dialogOpen}
            onOpenChange={setDialogOpen}
          />
        )}
      </div>
    );
  }

  const label = sanitizeCanvasText(resource.label, 120) || null;
  const displayUrl = surfaceState.url || targetUrl || validCanvasUrl;
  const address = addressParts(displayUrl);

  // Web app fallback: embedded persistent webview is desktop-only.
  if (!host.Surface) {
    return (
      <ViewEmpty
        icon={Palette}
        title={label || t(($) => $.view.canvas.web_title)}
        hint={t(($) => $.view.canvas.web_hint)}
        action={
          <a
            className={buttonVariants({ variant: "outline", size: "xs" })}
            href={validCanvasUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            {t(($) => $.view.canvas.open_external)}
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        }
      />
    );
  }

  const Surface = host.Surface;

  return (
    <div data-slot="canvas-view" className="@container/canvas flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <IconButton
          size="icon-xs"
          label={t(($) => $.view.preview.back)}
          disabled={!surfaceState.canGoBack}
          onClick={() => surfaceRef.current?.back()}
        >
          <ArrowLeft />
        </IconButton>
        <IconButton
          size="icon-xs"
          label={t(($) => $.view.canvas.forward)}
          disabled={!surfaceState.canGoForward}
          onClick={() => surfaceRef.current?.forward()}
        >
          <ArrowRight />
        </IconButton>
        <IconButton
          size="icon-xs"
          label={t(($) => $.view.preview.reload)}
          onClick={() => surfaceRef.current?.reload()}
        >
          <RotateCw />
        </IconButton>

        <span
          dir="ltr"
          title={displayUrl}
          className="flex min-w-0 flex-1 rounded-md bg-muted px-2.5 py-1 text-caption font-medium text-muted-foreground"
        >
          <span className="min-w-0 truncate">{address.canvas}</span>
          {address.frame && <span className="max-w-1/2 shrink-0 truncate text-foreground">{address.frame}</span>}
        </span>

        <IconButton
          // Takes the keyboard when it leaves the page: unlike Back, never disabled.
          ref={toolbarFocusRef}
          size="icon-xs"
          label={t(($) => $.view.canvas.focus_canvas)}
          onClick={() => surfaceRef.current?.focusCanvas()}
        >
          <Scan />
        </IconButton>
        <IconButton
          size="icon-xs"
          label={t(($) => $.view.canvas.open_external)}
          nativeButton={false}
          render={<a href={displayUrl} target="_blank" rel="noreferrer noopener" />}
        >
          <ExternalLink />
        </IconButton>
        {onFullFrameChange && (
          <IconButton
            size="icon-xs"
            label={fullFrame ? t(($) => $.view.canvas.exit_full_frame) : t(($) => $.view.canvas.full_frame)}
            onClick={() => onFullFrameChange(!fullFrame)}
          >
            {fullFrame ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        )}

        {!actionsElsewhere && (
          <CanvasTaskActions
            issue={issue}
            canvasUrl={validCanvasUrl}
            selection={selection}
            readOnly={readOnly}
            guest={guest}
            surfaceUnavailable={gone}
            onFrameUpdated={handleFrameUpdated}
          />
        )}
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <Surface
          canvasUrl={validCanvasUrl}
          targetUrl={targetUrl}
          fallbackCanvasName={label}
          issueId={issue.id}
          readOnly={readOnly}
          onSelectionChange={handleSelectionChange}
          onSurfaceStateChange={setSurfaceState}
          onFocusOut={handleFocusOut}
          surfaceRef={surfaceRef}
        />
      </div>
    </div>
  );
}
