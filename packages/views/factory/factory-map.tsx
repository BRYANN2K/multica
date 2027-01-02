"use client";

/**
 * The map: zones, the lines between steps, the steps themselves and what moves
 * on them. Geometry comes from `layout.ts`; this draws it and handles the keys,
 * the drops and the moving work.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { paletteColor } from "@multica/core/appearance";
import { isBuiltInIssueStatus } from "@multica/core/issue-statuses";
import type { FactoryLive, FactoryStepLive } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { GripVertical, Plus } from "@multica/ui/icons";
import { useT } from "../i18n";
import { useRestoredScrollRef } from "../platform/scroll-restoration";
import { FlowCanvas, LINE_INK, type Wave } from "./flow-canvas";
import { layoutFactory, type Layout, type LayoutNode, type LayoutRoute, type Point } from "./layout";
import { liveEvents } from "./live";
import { zoneColors, type FactoryModel, type FactoryStepModel } from "./model";
import { AddStepCard, EndBlock, FoldCard, LanesBand, StepCard, type CardContext, type FollowInfo } from "./step-card";

export interface MapEditing {
  changed: ReadonlySet<string>;
  onInsert: (index: number, zoneKey?: string) => void;
  onMove: (key: string, index: number) => void;
  onNudge: (key: string, by: -1 | 1) => void;
  /** Something from the palette dropped on a step. */
  onDrop: (key: string, payload: string) => void;
  onDelete: (key: string) => void;
}

export interface FactoryMapProps {
  name: string;
  model: FactoryModel;
  live: FactoryLive | null;
  context: CardContext;
  selected?: string | null;
  follow?: { info: Map<string, FollowInfo>; keys: readonly string[]; lane: string | null };
  editing?: MapEditing;
  /** Marks each step with the model of its runs on the lane shown ("" for every lane). */
  models?: {
    of: (stepKey: string, laneKey: string) => { provider: string; label: string } | null;
    open: (stepKey: string, laneKey: string) => void;
  };
  /** Shown under the map, inside the scrolling area. */
  footer?: ReactNode;
  className?: string;
  /** The map alone, as read in a studio: cards of one size, a color for each zone, no moving work. */
  plain?: boolean;
}

export const DRAG_STEP = "application/x-factory-step";
export const DRAG_GIFT = "application/x-factory-gift";

/** A level and upright path with rounded corners. */
export function roundedPath(points: readonly Point[], radius = 9): string {
  if (points.length < 2) return "";
  let d = `M${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1]!;
    const [x, y] = points[i]!;
    const [nx, ny] = points[i + 1]!;
    const before = Math.hypot(x - px, y - py) || 1;
    const after = Math.hypot(nx - x, ny - y) || 1;
    const r = Math.min(radius, before / 2, after / 2);
    d += ` L${x - ((x - px) / before) * r} ${y - ((y - py) / before) * r} Q${x} ${y} ${x + ((nx - x) / after) * r} ${y + ((ny - y) / after) * r}`;
  }
  const end = points[points.length - 1]!;
  return `${d} L${end[0]} ${end[1]}`;
}

function arrowOf(route: LayoutRoute): string {
  const [x, y] = route.points[route.points.length - 1]!;
  const [px, py] = route.points[route.points.length - 2] ?? [x - 1, y];
  const length = Math.hypot(x - px, y - py) || 1;
  const dx = (x - px) / length;
  const dy = (y - py) / length;
  return `M${x} ${y} L${x - 7 * dx - 3.6 * dy} ${y - 7 * dy + 3.6 * dx} L${x - 7 * dx + 3.6 * dy} ${y - 7 * dy - 3.6 * dx} Z`;
}

const BASE_ALPHA: Record<LayoutRoute["kind"], number> = { next: 1, back: 0.88, skip: 0.88, route: 0.8 };

// Deterministic phase accent palette assigned dynamically by zone order (zero hardcoded phase names).
const ZONE_ACCENTS = [
  "oklch(0.72 0.16 290)",
  "oklch(0.75 0.14 225)",
  "oklch(0.78 0.15 75)",
  "oklch(0.75 0.15 162)",
  "oklch(0.73 0.16 350)",
  "oklch(0.74 0.14 255)",
] as const;

const Lines = memo(function Lines({
  layout,
  dim,
  isSpine,
  radius,
}: {
  layout: Layout;
  dim: (route: LayoutRoute) => number;
  isSpine: (route: LayoutRoute) => boolean;
  radius?: number;
}) {
  return (
    <svg aria-hidden width={layout.width} height={layout.height} className={cn("pointer-events-none absolute top-0 left-0", LINE_INK)}>
      {layout.routes.map((route) => (
        <g
          key={route.id}
          data-route={route.id}
          data-route-kind={route.kind}
          opacity={dim(route)}
          className="transition-opacity duration-150 motion-reduce:transition-none"
        >
          <path
            d={roundedPath(route.points, radius)}
            fill="none"
            stroke="currentColor"
            // Half a pixel over, so one pixel is one pixel.
            transform="translate(0.5 0.5)"
            strokeOpacity={0.34}
            strokeWidth={1}
            strokeDasharray={route.kind === "back" ? "5 4" : isSpine(route) ? undefined : "2 4"}
          />
          <path d={arrowOf(route)} fill="currentColor" fillOpacity={0.95} transform="translate(0.5 0.5)" />
        </g>
      ))}
    </svg>
  );
});

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width || 1000;
}

const centre = (n: LayoutNode): Point => [n.x + n.w / 2, n.y + n.h / 2];

export function FactoryMap({ name, model, live, context, selected, follow, editing, models, footer, className, plain = false }: FactoryMapProps) {
  const { t } = useT("factory");
  const scroller = useRef<HTMLDivElement>(null);
  const restore = useRestoredScrollRef("factory-map");
  const setScroller = useCallback(
    (node: HTMLDivElement | null) => {
      scroller.current = node;
      restore(node);
    },
    [restore],
  );
  const measured = useRef<HTMLDivElement>(null);
  const width = useWidth(measured);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [over, setOver] = useState<string | null>(null);
  const [hoveredStep, setHoveredStep] = useState<string | null>(null);
  const [selectedLane, setSelectedLane] = useState<string | null>(null);
  const activeLane = !follow && selectedLane && model.lanes.some((lane) => lane.key === selectedLane) ? selectedLane : null;
  const openModel = useCallback((key: string) => models?.open(key, activeLane ?? ""), [models, activeLane]);

  const steps = useMemo(() => new Map([...model.path, ...model.aside, ...(model.done ? [model.done] : [])].map((s) => [s.key, s])), [model]);
  const numbers = useMemo(() => new Map((live?.steps ?? []).map((s) => [s.status_key, s])), [live]);

  const isEditing = !!editing;
  const isFollowing = !!follow;
  const layout = useMemo(
    () =>
      layoutFactory({
        width,
        steps: model.path.map((s) => ({ key: s.key, zoneKey: s.zoneKey })),
        zones: model.zones,
        edges: model.edges,
        // Lanes render as a compact pill switcher at the top of the map instead of splitting the flow.
        bandBefore: null,
        // The plain map ends with its last step.
        end: plain ? undefined : model.done?.key,
        expanded,
        editing: isEditing,
        short: isFollowing,
        railLabels: true,
        plain,
      }),
    [width, model, expanded, isEditing, isFollowing, plain],
  );

  // A step somebody selected opens the zone that folds it away.
  useEffect(() => {
    if (!selected) return;
    const fold = layout.nodes.find((n) => n.kind === "fold" && n.stepKeys.includes(selected));
    if (fold) setExpanded((now) => new Set(now).add(fold.id));
  }, [selected, layout]);

  const toggle = useCallback((id: string) => {
    setExpanded((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const cards = useMemo(() => ({ ...context, onToggleZone: toggle }), [context, toggle]);

  const stepOrder = useMemo(() => {
    const map = new Map<string, number>();
    model.path.forEach((s, i) => map.set(s.key, i));
    if (model.done) map.set(model.done.key, model.path.length);
    return map;
  }, [model.path, model.done]);

  // Keep every card connected at rest without restoring crossing spaghetti:
  // 1) Explicit `next` edges and adjacent forward `route` edges.
  // 2) For any step without a visible outgoing edge, its nearest forward `route` (or sole back-loop edge).
  // 3) For any step (after the first) without a visible incoming edge, its nearest incoming forward `route`.
  const primaryRouteIds = useMemo(() => {
    const ids = new Set<string>();
    const hasOut = new Set<string>();
    const hasIn = new Set<string>();
    const add = (r: LayoutRoute) => {
      ids.add(r.id);
      hasOut.add(r.from);
      hasIn.add(r.to);
    };
    const distance = (r: LayoutRoute) => {
      const a = stepOrder.get(r.from);
      const b = stepOrder.get(r.to);
      return a !== undefined && b !== undefined ? b - a : Number.POSITIVE_INFINITY;
    };
    for (const r of layout.routes) {
      if (r.kind === "next" || (r.kind === "route" && (r.from === "band" || r.to === "band" || distance(r) === 1))) {
        add(r);
      }
    }
    for (const step of model.path) {
      if (hasOut.has(step.key)) continue;
      const forward = layout.routes
        .filter((r) => r.from === step.key && r.kind === "route" && distance(r) > 0)
        .sort((a, b) => distance(a) - distance(b));
      if (forward[0]) {
        add(forward[0]);
      } else if (!plain) {
        const only = layout.routes.filter((r) => r.from === step.key && r.kind === "back");
        if (only.length === 1) add(only[0]!);
      }
    }
    for (const step of model.path.slice(1)) {
      if (hasIn.has(step.key)) continue;
      const incoming = layout.routes
        .filter((r) => r.to === step.key && r.kind === "route" && distance(r) > 0)
        .sort((a, b) => distance(a) - distance(b));
      if (incoming[0]) add(incoming[0]);
    }
    return ids;
  }, [layout.routes, model.path, stepOrder, plain]);

  const isSpine = useCallback((route: LayoutRoute) => primaryRouteIds.has(route.id), [primaryRouteIds]);

  const focusedStep = hoveredStep ?? selected ?? null;
  const dim = useCallback(
    (route: LayoutRoute) => {
      if (follow) {
        const at = follow.keys.indexOf(route.from);
        if (at >= 0 && follow.keys[at + 1] === route.to) return 1;
        return route.from === "band" || route.to === "band" ? 0.8 : 0.14;
      }
      if (isEditing) return BASE_ALPHA[route.kind];
      // Live map: keep primary connections visible at rest so no card is orphaned; reveal secondary return/jump wires on hover or selection.
      if (isSpine(route)) return BASE_ALPHA.next;
      if (focusedStep && (route.from === focusedStep || route.to === focusedStep)) return 0.92;
      return 0;
    },
    [follow, isEditing, isSpine, focusedStep],
  );

  // ---- the work that moved since the last read ----
  const before = useRef<FactoryLive | null>(null);
  const [waves, setWaves] = useState<Wave[]>([]);
  useEffect(() => {
    if (!live) return;
    const events = liveEvents(before.current, live);
    before.current = live;
    if (events.length === 0) return;
    const nodeOf = (key: string) => layout.nodes.find((n) => n.key === key || n.stepKeys.includes(key));
    const next: Wave[] = [];
    for (const event of events) {
      const to = nodeOf(event.to);
      const from = nodeOf(event.from);
      if (!to || !from) continue;
      const moved = event.kind === "moved";
      const route = layout.routes.find((r) => r.to === to.id && (!moved || r.from === from.id));
      next.push({
        id: `${live.generated_at}:${event.taskId}:${event.kind}`,
        route: route?.id ?? null,
        from: centre(from),
        to: centre(to),
        kind: moved ? "travel" : event.kind === "failed" ? "fail" : "wave",
        hue: event.agentId ? context.hueOfAgent(event.agentId) : null,
      });
    }
    setWaves(next);
  }, [live, layout, context]);

  // ---- arrows move between the steps ----
  const onKeyDown = (event: React.KeyboardEvent) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-step-button]")?.dataset.stepButton;
    if (!key) return;
    if (editing && event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      editing.onNudge(key, event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (editing && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      editing.onDelete(key);
      return;
    }
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction || event.metaKey || event.ctrlKey) return;
    const nodes = layout.nodes.filter((n) => n.kind !== "band");
    const current = nodes.find((n) => n.key === key || n.id === key);
    if (!current) return;
    const [x, y] = centre(current);
    const [dx, dy] = direction as [number, number];
    let best: LayoutNode | null = null;
    let score = Infinity;
    for (const node of nodes) {
      if (node === current) continue;
      const [nx, ny] = centre(node);
      const along = (nx - x) * dx + (ny - y) * dy;
      if (along <= 1) continue;
      const across = Math.abs((nx - x) * dy) + Math.abs((ny - y) * dx);
      const value = along + across * 3;
      if (value < score) {
        score = value;
        best = node;
      }
    }
    // Past the end of a row, the next card in reading order.
    if (!best && dx !== 0) best = nodes[nodes.indexOf(current) + dx] ?? null;
    if (!best) return;
    event.preventDefault();
    scroller.current?.querySelector<HTMLElement>(`[data-step-button="${CSS.escape(best.kind === "fold" ? best.id : best.key)}"]`)?.focus();
  };

  const counts = useMemo(() => {
    if (!live || model.lanes.length === 0) return null;
    const all = live.steps.every((s) => s.tasks.length >= s.total);
    if (!all) return null;
    const out: Record<string, number> = {};
    for (const step of live.steps) {
      if (step.status_key === model.done?.key) continue;
      for (const task of step.tasks) {
        const lane = task.lane_key ?? model.defaultLane;
        if (lane) out[lane] = (out[lane] ?? 0) + 1;
      }
    }
    return out;
  }, [live, model]);

  // The agents at work on each lane, as far as the loaded tasks say.
  const atWork = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const task of (live?.steps ?? []).flatMap((s) => s.tasks)) {
      const lane = task.lane_key ?? model.defaultLane;
      if (!lane || task.state !== "working" || !task.running_agent_id) continue;
      const found = (out[lane] ??= []);
      if (!found.includes(task.running_agent_id)) found.push(task.running_agent_id);
    }
    return out;
  }, [live, model.defaultLane]);

  const path = model.path;
  const dropProps = (node: LayoutNode, step: FactoryStepModel) => {
    if (!editing) return {};
    return {
      draggable: step.key !== "todo",
      onDragStart: (event: React.DragEvent) => {
        event.dataTransfer.setData(DRAG_STEP, step.key);
        event.dataTransfer.effectAllowed = "move";
      },
      onDragOver: (event: React.DragEvent) => {
        if (![DRAG_STEP, DRAG_GIFT].some((type) => event.dataTransfer.types.includes(type))) return;
        event.preventDefault();
        setOver(node.id);
      },
      onDragLeave: () => setOver((id) => (id === node.id ? null : id)),
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        setOver(null);
        const gift = event.dataTransfer.getData(DRAG_GIFT);
        if (gift) return editing.onDrop(step.key, gift);
        const moved = event.dataTransfer.getData(DRAG_STEP);
        if (!moved || moved === step.key) return;
        const box = event.currentTarget.getBoundingClientRect();
        const after = event.clientX > box.left + box.width / 2;
        const from = path.findIndex((s) => s.key === moved);
        let index = path.findIndex((s) => s.key === step.key) + (after ? 1 : 0);
        if (from >= 0 && from < index) index -= 1;
        editing.onMove(moved, index);
      },
    };
  };

  const total = (key: string) => numbers.get(key)?.total ?? 0;
  // On the plain map, a status outside the path is said only while it holds something.
  const aside = plain ? model.aside.filter((step) => total(step.key) > 0) : model.aside;
  const colors = useMemo(
    () => (plain ? zoneColors(model, (s) => (isBuiltInIssueStatus(s.key) || !s.status.color ? undefined : paletteColor(s.status.color))) : {}),
    [plain, model],
  );
  const railLeft = plain ? 0 : width < 480 ? 8 : 14;

  return (
    <div ref={setScroller} data-tab-scroll-root={editing ? undefined : "factory-map"} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto", className)}>
      {model.lanes.length > 0 && (
        <div className={cn("flex justify-center", plain ? "px-5 pt-3 pb-4.5" : "px-4 pt-3 pb-1")}>
          <LanesBand
            plain={plain}
            model={model}
            counts={counts}
            atWork={atWork}
            active={follow?.lane}
            selected={activeLane}
            onSelect={follow ? undefined : (key) => setSelectedLane((prev) => (prev === key ? null : key))}
          />
        </div>
      )}
      <div ref={measured} className={cn("w-full", plain && "mx-auto max-w-263", plain && model.lanes.length === 0 && "pt-4.5")}>
        <div
          role="group"
          aria-label={t(($) => $.map.label, { name })}
          aria-description={editing ? `${t(($) => $.map.keyboard_hint)} ${t(($) => $.edit.move_hint)}` : t(($) => $.map.keyboard_hint)}
          onKeyDown={onKeyDown}
          className="relative"
          style={{ height: layout.height }}
        >
          <Lines layout={layout} dim={dim} isSpine={isSpine} radius={plain ? 2 : undefined} />
          {!plain && <FlowCanvas routes={layout.routes} dim={dim} waves={waves} width={layout.width} height={layout.height} scroller={scroller} />}
          {layout.zones.map((zone) => {
            const zoneIndex = Math.max(0, model.zones.findIndex((z) => z.key === zone.key));
            const definition = model.zones[zoneIndex];
            const accent = plain ? (colors[zone.key] ?? "var(--muted-foreground)") : ZONE_ACCENTS[zoneIndex % ZONE_ACCENTS.length]!;
            const railTop = zone.y + 4;
            const railHeight = Math.max(64, zone.h - (plain ? 8 : 10));
            const tip = definition?.note ? `${definition.name} — ${definition.note}` : (definition?.name ?? "");
            const inner = (
              <>
                <span
                  aria-hidden
                  className={cn("absolute left-0 w-0.5 rounded-full", plain ? "inset-y-0" : "top-1 bottom-1")}
                  style={{ background: `linear-gradient(180deg, ${accent}, color-mix(in oklab, ${accent} 28%, transparent))` }}
                />
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full bg-background"
                  style={{ border: `1.5px solid ${accent}` }}
                />
                <span
                  dir="auto"
                  className={cn("truncate text-micro font-semibold tracking-wider uppercase select-none", plain && "shrink-0")}
                  style={{
                    writingMode: "vertical-rl",
                    transform: "rotate(180deg)",
                    color: accent,
                    // The plain map has room between its rows: a long name takes some.
                    maxHeight: plain ? railHeight + 20 : Math.max(40, railHeight - 20),
                  }}
                >
                  {definition?.name}
                </span>
              </>
            );
            return zone.foldable ? (
              <button
                key={zone.id}
                type="button"
                data-zone-rail={zone.key}
                onClick={() => toggle(zone.id)}
                title={t(($) => $.map.close_zone, { name: definition?.name ?? "" })}
                className="absolute flex w-7 flex-col items-center justify-center gap-1.5 pl-2 text-left transition-opacity hover:opacity-100"
                style={{ left: railLeft, top: railTop, height: railHeight }}
              >
                {inner}
              </button>
            ) : (
              <div
                key={zone.id}
                data-zone-rail={zone.key}
                title={tip}
                className="absolute flex w-7 flex-col items-center justify-center gap-1.5 pl-2"
                style={{ left: railLeft, top: railTop, height: railHeight }}
              >
                {inner}
              </div>
            );
          })}
          {layout.routes.map((route) =>
            route.label && dim(route) > 0.3 ? (
              <span
                key={route.id}
                className="absolute flex items-center justify-center overflow-hidden rounded-xs bg-background px-1.5 text-micro whitespace-nowrap text-muted-foreground"
                style={{ left: route.label.x, top: route.label.y, width: route.label.w, height: route.label.h }}
                title={route.label.text}
              >
                <span className="truncate">{route.label.text}</span>
              </span>
            ) : null,
          )}
          {layout.nodes.map((node) => {
            const step = steps.get(node.key);
            const stepLive: FactoryStepLive | undefined = numbers.get(node.key);
            let content: ReactNode = null;
            if (node.kind === "band") {
              content = (
                <LanesBand
                  model={model}
                  counts={counts}
                  atWork={atWork}
                  active={follow?.lane}
                  selected={activeLane}
                  onSelect={follow ? undefined : (key) => setSelectedLane((prev) => (prev === key ? null : key))}
                />
              );
            } else if (node.kind === "fold") {
              const live_ = { failed: 0, waits: 0, working: 0, queued: 0, idle: 0 };
              let sum = 0;
              for (const key of node.stepKeys) {
                const found = numbers.get(key);
                if (!found) continue;
                sum += found.total;
                for (const state of Object.keys(live_) as (keyof typeof live_)[]) live_[state] += found.by_state[state];
              }
              content = <FoldCard node={node} name={model.zones.find((z) => z.key === node.zoneKey)?.name ?? ""} total={sum} live={live_} context={cards} />;
            } else if (node.kind === "end") {
              content = <EndBlock count={live ? total(node.key) : null} context={cards} onOpen={() => context.onOpen(node.key)} />;
            } else if (step) {
              const laneDimmed = Boolean(activeLane && step.lanes.length > 0 && !step.lanes.includes(activeLane));
              const mark = models?.of(step.key, activeLane ?? follow?.lane ?? "");
              content = (
                <StepCard
                  modelProvider={mark?.provider}
                  modelLabel={mark?.label}
                  onModel={models ? openModel : undefined}
                  node={node}
                  step={step}
                  letters={model.letters}
                  lanes={model.lanes.length > 0}
                  live={stepLive}
                  context={cards}
                  follow={follow?.info.get(step.key)}
                  selected={selected === step.key}
                  plain={plain}
                  tint={step.zoneKey ? colors[step.zoneKey] : undefined}
                  dimmed={laneDimmed}
                  changed={editing?.changed.has(step.key)}
                  buttonProps={{
                    onClick: () => context.onOpen(step.key),
                    onFocus: () => setHoveredStep(step.key),
                    onBlur: () => setHoveredStep((prev) => (prev === step.key ? null : prev)),
                  }}
                >
                  {editing && step.key !== "todo" && (
                    <GripVertical aria-hidden className="pointer-events-none absolute top-1 right-1 size-3 text-muted-foreground opacity-0 transition-opacity group-hover/step:opacity-100 motion-reduce:transition-none" />
                  )}
                </StepCard>
              );
            }
            return (
              <div
                key={node.id}
                className={cn(
                  "absolute top-0 left-0 transition-transform duration-200 ease-ui-out motion-reduce:transition-none",
                  over === node.id && "rounded-lg ring-2 ring-ring",
                )}
                style={{ width: node.w, height: node.h, transform: `translate(${node.x}px, ${node.y}px)` }}
                onMouseEnter={step && node.kind === "step" ? () => setHoveredStep(step.key) : undefined}
                onMouseLeave={step && node.kind === "step" ? () => setHoveredStep((prev) => (prev === step.key ? null : prev)) : undefined}
                {...(step && node.kind === "step" ? dropProps(node, step) : {})}
              >
                {content}
              </div>
            );
          })}
          {editing &&
            layout.inserts.map((insert) => {
              const next = path[insert.index];
              return (
                <button
                  key={insert.index}
                  type="button"
                  data-insert={insert.index}
                  aria-label={next ? t(($) => $.edit.add_before, { name: next.status.name }) : t(($) => $.edit.add_end)}
                  title={next ? t(($) => $.edit.add_before, { name: next.status.name }) : t(($) => $.edit.add_end)}
                  onClick={() => editing.onInsert(insert.index, insert.zoneKey)}
                  onDragOver={(event) => {
                    if (!event.dataTransfer.types.includes(DRAG_STEP)) return;
                    event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const moved = event.dataTransfer.getData(DRAG_STEP);
                    const from = path.findIndex((s) => s.key === moved);
                    if (moved) editing.onMove(moved, from >= 0 && from < insert.index ? insert.index - 1 : insert.index);
                  }}
                  className="absolute z-20 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-md border border-surface-border bg-card text-foreground transition-colors hover:border-ring hover:bg-accent"
                  style={{ left: insert.x, top: insert.y }}
                >
                  <Plus aria-hidden className="size-3" />
                </button>
              );
            })}
        </div>
        {path.length <= 1 && editing && (
          <div className="flex justify-center px-10 pb-4">
            <AddStepCard onClick={() => editing.onInsert(path.length)} />
          </div>
        )}
        {(aside.length > 0 || (live?.lost ?? 0) > 0) && (
          <div className="flex flex-wrap items-center justify-center gap-2 px-10 pb-5">
            {aside.length > 0 && !plain && <span className="mr-1 text-caption text-muted-foreground">{t(($) => $.map.aside)}</span>}
            {aside.map((step) => (
              <button
                key={step.key}
                type="button"
                data-step-button={step.key}
                aria-pressed={selected === step.key}
                onClick={() => context.onOpen(step.key)}
                className={cn(
                  "flex h-7 items-center gap-2 rounded-md border border-dashed border-surface-border px-2.5 text-caption transition-colors hover:bg-muted",
                  selected === step.key && "border-ring",
                )}
              >
                <span className="max-w-48 truncate">{step.status.name}</span>
                <span className="text-muted-foreground tabular-nums">{total(step.key)}</span>
              </button>
            ))}
            {(live?.lost ?? 0) > 0 && <span className="text-caption text-warning">{t(($) => $.map.lost, { count: live!.lost })}</span>}
          </div>
        )}
        {footer}
      </div>
    </div>
  );
}
