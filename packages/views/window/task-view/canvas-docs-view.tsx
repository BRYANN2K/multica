"use client";

/**
 * Design documents view (capture 10):
 * - The frames of the task from the linked design canvas, with their name,
 *   approval state, and a small preview image.
 * - What is missing among the states the task's brief asks for, only when the
 *   task description explicitly lists them.
 * - The task's own deliverables.
 *
 * Shows strictly what the data says — never invents rules, components, or states.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  canvasLink,
  extractTaskFrameRefs,
  isAllowedCanvasOrigin,
  matchBriefStatesForFrame,
  normalizeCanvasUrl,
  parseBriefExpectedStates,
  parseCanvasLocation,
  resolveFrameStatus,
  sanitizeCanvasText,
  selectProjectCanvas,
  type CanvasFrameStatusCategory,
  type CanvasFrameStatusDef,
  type CanvasFrameSummary,
} from "@multica/core/design-canvas";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectResourcesOptions } from "@multica/core/projects";
import type { Issue } from "@multica/core/types";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import {
  CircleAlert,
  ExternalLink,
  Layers,
  Lock,
  Package,
  Palette,
  RotateCw,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { titleLinkPayload } from "../../common/title-link";
import { useT } from "../../i18n";
import { useTaskWorkflow } from "../../issues/components/task-flow";
import { useNavigation } from "../../navigation";
import { useDesignCanvasHost } from "../../platform";
import { useSendTaskChatMessage } from "./canvas-actions";
import { DeliverableFiles, useDeliverables } from "./sheet/deliverables";
import { ViewBox, ViewEmpty, ViewFailed, ViewLoading, ViewPage } from "./shell";
import type { TaskViewProps } from "./types";

const STATUS_BADGE_TONE: Record<CanvasFrameStatusCategory, string> = {
  draft: "bg-muted text-muted-foreground",
  review: "bg-warning/15 text-warning",
  approved: "bg-success/15 text-success",
  done: "bg-brand/15 text-brand",
};

function FrameThumbnail({
  canvasUrl,
  frameId,
  frameName,
  portrait,
}: {
  canvasUrl: string;
  frameId: string;
  frameName: string;
  portrait: boolean;
}) {
  const host = useDesignCanvasHost();
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(host.readThumbnail));

  useEffect(() => {
    if (!host.readThumbnail) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void host
      .readThumbnail(canvasUrl, frameId)
      .then((res) => {
        if (cancelled) return;
        setSrc(res.ok ? res.dataUrl : null);
      })
      .catch(() => {
        if (!cancelled) setSrc(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [host, canvasUrl, frameId]);

  if (loading) {
    return <Skeleton className="h-36 w-full rounded-none" />;
  }
  if (!src) {
    return (
      <div className="flex h-36 w-full items-center justify-center bg-muted/40">
        <Layers aria-hidden className="size-6 text-faint-foreground" />
      </div>
    );
  }
  return (
    <div className="flex h-36 w-full items-center justify-center overflow-hidden bg-muted/40">
      <img
        src={src}
        alt={frameName}
        className={
          portrait
            ? "h-full max-w-full object-contain py-1.5"
            : "h-full w-full object-cover object-top"
        }
      />
    </div>
  );
}

export interface CanvasFramesSectionProps {
  issue: Issue;
  readOnly?: boolean;
  guest?: boolean;
  /** Optional callback to open a frame directly in the live canvas view. */
  onOpenFrame?: (frameUrl: string) => void;
  /** Optional override for sending a missing-state request to the task chat. */
  onSendMessage?: (content: string) => Promise<boolean>;
  /** When true, renders nothing if no design canvas is linked (for embedding in `DocumentView`). */
  hideWhenUnlinked?: boolean;
}

export function CanvasFramesSection({
  issue,
  readOnly = false,
  guest = false,
  onOpenFrame,
  onSendMessage,
  hideWhenUnlinked = false,
}: CanvasFramesSectionProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const host = useDesignCanvasHost();
  const workflow = useTaskWorkflow(issue);
  const { send: defaultSend, isPending: sendingDefault } = useSendTaskChatMessage(issue, guest);
  const [askingFrameId, setAskingFrameId] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const resourcesQuery = useQuery({
    ...projectResourcesOptions(wsId, issue.project_id ?? ""),
    enabled: Boolean(issue.project_id),
  });
  const timelineQuery = useQuery(issueTimelineOptions(issue.id));

  const resource = resourcesQuery.data
    ? selectProjectCanvas(resourcesQuery.data, workflow?.id)
    : null;
  const normalizedUrl = resource ? normalizeCanvasUrl(resource.resource_ref.url) : null;
  const validCanvasUrl =
    normalizedUrl && isAllowedCanvasOrigin(normalizedUrl) ? normalizedUrl : null;
  const canvasId = validCanvasUrl ? parseCanvasLocation(validCanvasUrl, validCanvasUrl)?.canvasId ?? null : null;

  const referencedFrameIds = useMemo(() => {
    if (!validCanvasUrl) return [];
    const texts: (string | null | undefined)[] = [
      issue.description,
      ...(timelineQuery.data ?? []).map((entry) => entry.content),
    ];
    return extractTaskFrameRefs(texts, validCanvasUrl);
  }, [issue.description, timelineQuery.data, validCanvasUrl]);

  const briefExpectations = useMemo(
    () => parseBriefExpectedStates(issue.description),
    [issue.description],
  );

  const [state, setState] = useState<{
    loading: boolean;
    error: "signed-out" | "offline" | "failed" | null;
    frames: CanvasFrameSummary[];
    allFrameNames: string[];
    statuses: CanvasFrameStatusDef[];
  }>({ loading: false, error: null, frames: [], allFrameNames: [], statuses: [] });

  useEffect(() => {
    if (!validCanvasUrl || !canvasId || !host.readCanvasFrames) {
      setState({ loading: false, error: null, frames: [], allFrameNames: [], statuses: [] });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));

    const load = async () => {
      const overview = await host.readCanvasFrames!(validCanvasUrl, canvasId, reloadToken > 0);
      if (cancelled) return;
      if (!overview.ok) {
        setState({
          loading: false,
          error:
            overview.kind === "signed-out"
              ? "signed-out"
              : overview.kind === "offline"
                ? "offline"
                : "failed",
          frames: [],
          allFrameNames: [],
          statuses: [],
        });
        return;
      }

      const visible = overview.overview.frames.filter((f) => !f.hidden);
      let frames: CanvasFrameSummary[];
      if (referencedFrameIds.length > 0) {
        const byId = new Map(visible.map((f) => [f.id, f] as const));
        frames = referencedFrameIds
          .map((id) => byId.get(id))
          .filter((f): f is CanvasFrameSummary => Boolean(f));
        // Fetch any referenced frame that lives outside the overview list (if host supports it).
        if (host.readFrame) {
          for (const id of referencedFrameIds) {
            if (byId.has(id)) continue;
            const res = await host.readFrame(validCanvasUrl, id);
            if (!cancelled && res.ok) frames.push(res.frame);
          }
        }
      } else {
        frames = visible;
      }

      if (!cancelled) {
        setState({
          loading: false,
          error: null,
          frames,
          allFrameNames: visible.map((f) => f.name),
          statuses: overview.overview.frameStatuses,
        });
      }
    };

    void load().catch(() => {
      if (!cancelled) setState({ loading: false, error: "failed", frames: [], allFrameNames: [], statuses: [] });
    });

    return () => {
      cancelled = true;
    };
  }, [validCanvasUrl, canvasId, host, referencedFrameIds, reloadToken]);

  if (!issue.project_id) {
    return hideWhenUnlinked ? null : (
      <ViewEmpty icon={Palette} title={t(($) => $.view.canvas.no_project)} />
    );
  }
  if (resourcesQuery.isPending) {
    return hideWhenUnlinked ? null : <ViewLoading />;
  }
  if (!resource || !validCanvasUrl || !canvasId) {
    if (hideWhenUnlinked) return null;
    return (
      <ViewBox icon={Layers} title={t(($) => $.view.canvas_docs.frames_title)}>
        <p className="text-label text-muted-foreground">{t(($) => $.view.canvas.none)}</p>
        <Button
          variant="outline"
          size="xs"
          className="self-start"
          onClick={() => push(paths.projectDetail(issue.project_id!))}
        >
          {t(($) => $.view.canvas.open_setting)}
        </Button>
      </ViewBox>
    );
  }

  // Web app fallback when no desktop canvas RPC is present.
  if (!host.readCanvasFrames) {
    return (
      <ViewBox icon={Layers} title={t(($) => $.view.canvas_docs.frames_title)}>
        <p className="text-label text-muted-foreground">{t(($) => $.view.canvas.web_hint)}</p>
        <a
          className={cn(buttonVariants({ variant: "outline", size: "xs" }), "self-start")}
          href={validCanvasUrl}
          target="_blank"
          rel="noreferrer noopener"
        >
          {t(($) => $.view.canvas.open_external)}
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      </ViewBox>
    );
  }

  const allFrameNames = state.allFrameNames;
  const cards = state.frames.map((frame) => {
    const status = resolveFrameStatus(frame.approval, state.statuses);
    const states = matchBriefStatesForFrame(frame.name, briefExpectations, allFrameNames);
    const missing = states.filter((s) => !s.present).map((s) => s.state);
    const link = canvasLink(validCanvasUrl, { canvasId, frameId: frame.id }) ?? validCanvasUrl;
    return { frame, status, states, missing, link };
  });

  const totalMissing = cards.reduce((acc, card) => acc + card.missing.length, 0);
  const hasBriefStates = cards.some((card) => card.states.length > 0);
  const aside = state.loading
    ? undefined
    : hasBriefStates
      ? totalMissing > 0
        ? t(($) => $.view.canvas_docs.missing_count, { count: totalMissing })
        : t(($) => $.view.canvas_docs.all_complete, { count: cards.length })
      : cards.length > 0
        ? t(($) => $.view.canvas_docs.frame_count, { count: cards.length })
        : undefined;
  const tone = hasBriefStates ? (totalMissing > 0 ? "warning" : "success") : "muted";

  const askMissing = async (frame: CanvasFrameSummary, link: string, missing: string[]) => {
    if (readOnly || guest || askingFrameId || sendingDefault) return;
    setAskingFrameId(frame.id);
    try {
      const label = sanitizeCanvasText(frame.name, 120) || t(($) => $.view.canvas.plain_frame);
      const mdLink = titleLinkPayload(label, link.replace(/\(/g, "%28").replace(/\)/g, "%29")).text;
      const body = `${mdLink}\n\n${t(($) => $.view.canvas_docs.ask_missing_message, {
        states: missing.join(", "),
      })}`;
      const ok = onSendMessage ? await onSendMessage(body) : await defaultSend(body);
      if (ok) {
        toast.success(t(($) => $.view.canvas_docs.ask_missing_sent));
      } else {
        toast.error(t(($) => $.view.canvas.read_notes_failed));
      }
    } catch {
      toast.error(t(($) => $.view.canvas.read_notes_failed));
    } finally {
      setAskingFrameId(null);
    }
  };

  return (
    <ViewBox
      icon={Layers}
      title={t(($) => $.view.canvas_docs.frames_title)}
      aside={aside}
      tone={tone}
    >
      {state.loading ? (
        <div className="grid grid-cols-1 gap-3 @lg/view:grid-cols-2 @3xl/view:grid-cols-3">
          {Array.from({ length: 3 }, (_, idx) => (
            <div key={idx} className="overflow-hidden rounded-lg border bg-card">
              <Skeleton className="h-36 w-full rounded-none" />
              <div className="space-y-2 p-3">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      ) : state.error === "signed-out" ? (
        <div role="status" className="flex flex-wrap items-center gap-2 py-2 text-label text-muted-foreground">
          <Lock aria-hidden className="size-4 shrink-0" />
          <span>{t(($) => $.view.canvas.signed_out_docs)}</span>
          <div className="ml-auto flex items-center gap-1.5">
            {onOpenFrame ? (
              <Button size="xs" variant="outline" onClick={() => onOpenFrame(validCanvasUrl)}>
                {t(($) => $.view.canvas.open_to_sign_in)}
              </Button>
            ) : (
              <a
                className={buttonVariants({ variant: "outline", size: "xs" })}
                href={validCanvasUrl}
                target="_blank"
                rel="noreferrer noopener"
              >
                {t(($) => $.view.canvas.open_external)}
                <ExternalLink aria-hidden className="size-3.5" />
              </a>
            )}
            <Button size="xs" variant="ghost" onClick={() => setReloadToken((n) => n + 1)}>
              <RotateCw aria-hidden className="size-3.5" />
              {t(($) => $.view.retry)}
            </Button>
          </div>
        </div>
      ) : state.error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 py-2 text-label text-muted-foreground">
          <CircleAlert aria-hidden className="size-4 shrink-0 text-destructive" />
          <span>
            {state.error === "offline"
              ? t(($) => $.view.canvas.offline_title)
              : t(($) => $.view.failed)}
          </span>
          <Button
            size="xs"
            variant="outline"
            className="ml-auto"
            onClick={() => setReloadToken((n) => n + 1)}
          >
            {t(($) => $.view.retry)}
          </Button>
        </div>
      ) : cards.length === 0 ? (
        <p className="text-label text-muted-foreground">{t(($) => $.view.canvas_docs.no_frames)}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 @lg/view:grid-cols-2 @3xl/view:grid-cols-3">
          {cards.map(({ frame, status, states, missing, link }) => {
            const safeName = sanitizeCanvasText(frame.name, 120) || t(($) => $.view.canvas.plain_frame);
            const statusLabel =
              status.name || t(($) => $.view.canvas_docs.status[status.category]);
            return (
              <article
                key={frame.id}
                data-slot="canvas-doc-frame"
                className="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-surface-raised"
              >
                <FrameThumbnail
                  canvasUrl={validCanvasUrl}
                  frameId={frame.id}
                  frameName={safeName}
                  portrait={frame.height > frame.width && frame.width > 0}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-2 border-t p-3">
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <h4 dir="auto" className="min-w-0 truncate text-label font-semibold text-foreground">
                      {safeName}
                    </h4>
                    <span
                      className={cn(
                        "shrink-0 rounded-sm px-1.5 py-0.5 text-micro font-medium",
                        STATUS_BADGE_TONE[status.category],
                      )}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  {states.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {states.map((entry) => (
                        <span
                          key={entry.state}
                          className={cn(
                            "rounded-sm px-1.5 py-0.5 text-micro font-medium",
                            entry.present
                              ? "bg-muted text-muted-foreground"
                              : "bg-warning/15 text-warning",
                          )}
                        >
                          {entry.present
                            ? entry.state
                            : t(($) => $.view.canvas_docs.state_missing, { state: entry.state })}
                        </span>
                      ))}
                    </div>
                  )}

                  {missing.length > 0 && !readOnly && !guest && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="mt-auto self-start"
                      disabled={askingFrameId !== null || sendingDefault}
                      onClick={() => void askMissing(frame, link, missing)}
                    >
                      <Palette aria-hidden className="size-3.5" />
                      {t(($) => $.view.canvas_docs.ask_missing)}
                    </Button>
                  )}

                  {missing.length === 0 && (
                    <div className="mt-auto flex items-center pt-1">
                      {onOpenFrame ? (
                        <button
                          type="button"
                          onClick={() => onOpenFrame(link)}
                          className="rounded-xs text-caption text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {t(($) => $.view.canvas_docs.open_frame)}
                        </button>
                      ) : (
                        <a
                          href={link}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 rounded-xs text-caption text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {t(($) => $.view.canvas_docs.open_frame)}
                          <ExternalLink aria-hidden className="size-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </ViewBox>
  );
}

export interface CanvasDocumentsViewProps extends TaskViewProps {
  onOpenFrame?: (frameUrl: string) => void;
  onSendMessage?: (content: string) => Promise<boolean>;
}

/**
 * Full design documents view (capture 10): the task's frames with thumbnail,
 * status, and any missing brief states, followed by the task's deliverables.
 */
export function CanvasDocumentsView({
  issue,
  stepName,
  readOnly,
  guest,
  onOpenFrame,
  onSendMessage,
}: CanvasDocumentsViewProps) {
  const { t } = useT("factory");
  const deliverables = useDeliverables(issue);

  if (deliverables.failed && deliverables.files.length === 0) {
    return <ViewFailed onRetry={deliverables.retry} />;
  }

  return (
    <ViewPage title={stepName} lead={t(($) => $.view.canvas_docs.lead)}>
      <CanvasFramesSection
        issue={issue}
        readOnly={readOnly}
        guest={guest}
        onOpenFrame={onOpenFrame}
        onSendMessage={onSendMessage}
      />

      <ViewBox
        icon={Package}
        title={t(($) => $.view.document.delivered)}
        aside={deliverables.files.length || undefined}
      >
        {deliverables.files.length === 0 ? (
          <p className="text-label text-muted-foreground">
            {deliverables.loading ? t(($) => $.view.loading) : t(($) => $.task_sheet.no_deliverables)}
          </p>
        ) : (
          <div className="-mx-2">
            <DeliverableFiles issue={issue} deliverables={deliverables} />
          </div>
        )}
      </ViewBox>
    </ViewPage>
  );
}
