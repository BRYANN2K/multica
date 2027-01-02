"use client";

// The Studio dock: Home, Inbox, then the project's studios in the order of the
// chain. It folds by the room it is given, measured on two hidden copies of
// itself, and sits in the middle of the window when there is room for that.

import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { ChevronDown, ChevronRight, CircleDot, Columns3, House, Inbox, Layers, Repeat, Workflow, type IconComponent } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { BUILT_IN } from "../../factory/step-glyph";
import { stepIcon } from "../../factory/step-icons";
import { useT } from "../../i18n";
import { StatusIcon } from "../../issues/components/status-icon";
import { foldOf, type DockFold, type LitEntry } from "./dock-model";
import type { Studio } from "./use-studios";

const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;
const FOCUS = "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring";

interface Entry {
  id: string;
  label: string;
  icon: ReactNode;
  lit: boolean;
  /** One of the studios: a step of the chain. */
  step?: boolean;
  /** The color of a studio, shown only while it is lit. */
  color?: string;
  tone?: string;
  count?: number;
  /** What the count says when spoken; without it, how many wait. */
  countLabel?: string;
  /** A count that asks for a decision; the others are only said. */
  asks?: boolean;
  onSelect: () => void;
}

function studioIcon(studio: Studio): ReactNode {
  const Named = studio.known ? stepIcon(studio.icon) : Layers;
  return Named ? (
    <Named aria-hidden className="size-4" />
  ) : (
    <StatusIcon status={studio.key} category={studio.category} icon={studio.icon} inheritColor className="size-4" />
  );
}

const studioTone = (studio: Studio) =>
  !studio.known ? "text-foreground" : studio.color ? undefined : (BUILT_IN[studio.key] ?? "text-foreground");

const plain = (id: string, label: string, Icon: IconComponent, lit: boolean, onSelect: () => void): Entry => ({
  id,
  label,
  icon: <Icon aria-hidden className="size-4" />,
  lit,
  onSelect,
});

/** The color of a lit entry; nothing else in the dock is colored. */
const paint = (entry: Entry) => (entry.lit && entry.color ? { color: entry.color } : undefined);

/** The wash and the bar under the entry one is on. */
function Lit({ entry }: { entry: Entry }) {
  return entry.lit ? (
    <span aria-hidden className={cn("pointer-events-none absolute inset-0 text-foreground", entry.tone)} style={paint(entry)}>
      <span className="absolute inset-0 bg-current opacity-8" />
      <span data-slot="dock-bar" className="absolute inset-x-0 bottom-0 h-0.5 bg-current" />
    </span>
  ) : null;
}

function Count({ entry, className }: { entry: Entry; className?: string }) {
  return entry.count ? (
    <span
      aria-hidden
      className={cn(
        "text-micro leading-none tabular-nums",
        entry.asks ? "flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-warning/15 px-1 text-warning" : "text-muted-foreground",
        className,
      )}
    >
      {entry.count > 99 ? "99+" : entry.count}
    </span>
  ) : null;
}

function DockButton({ entry, fold }: { entry: Entry; fold: DockFold }) {
  const { t } = useT("window");
  const stacked = fold === "full";
  const labelled = stacked || entry.lit;
  return (
    <button
      type="button"
      data-dock={entry.id}
      aria-current={entry.lit ? "page" : undefined}
      aria-label={
        entry.count ? `${entry.label}, ${entry.countLabel ?? t(($) => $.modes.count, { count: entry.count })}` : entry.label
      }
      title={labelled ? undefined : entry.label}
      onClick={entry.onSelect}
      className={cn(
        "relative flex h-full shrink-0 items-center justify-center text-muted-foreground hover:bg-surface-hover hover:text-foreground",
        stacked ? "min-w-17.5 flex-col gap-1 px-2" : "min-w-10 gap-1.5 px-2.5",
        entry.lit && "text-foreground",
        FOCUS,
      )}
      style={NO_DRAG}
    >
      <Lit entry={entry} />
      <span className="relative flex">
        <span className={cn("flex", entry.lit && entry.tone)} style={paint(entry)}>
          {entry.icon}
        </span>
        {stacked && <Count entry={entry} className="absolute -top-1 left-full ml-0.5" />}
      </span>
      {labelled && <span className="relative max-w-24 truncate text-micro leading-tight font-medium">{entry.label}</span>}
      {!stacked && <Count entry={entry} className="relative" />}
    </button>
  );
}

const separator = <span aria-hidden className="mx-2 h-7 w-px shrink-0 self-center bg-border" />;

/** The studios behind one button, which says where one is. */
function StudioMenu({ entries }: { entries: Entry[] }) {
  const { t } = useT("window");
  const here = entries.find((entry) => entry.lit);
  const label = t(($) => $.studio.studios);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={here ? `${label}: ${here.label}` : label}
        className={cn(
          "relative flex h-full min-w-10 shrink items-center justify-center gap-1 px-2 text-muted-foreground hover:bg-surface-hover hover:text-foreground data-popup-open:bg-surface-hover",
          here && "text-foreground",
          FOCUS,
        )}
        style={NO_DRAG}
      >
        {here && <Lit entry={here} />}
        {here ? (
          <span className={cn("relative flex", here.tone)} style={paint(here)}>
            {here.icon}
          </span>
        ) : (
          <Layers aria-hidden className="size-4" />
        )}
        <span className="relative max-w-20 truncate text-micro font-medium">{here?.label ?? label}</span>
        <ChevronDown aria-hidden className="relative size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="max-h-96 w-56">
        {entries.map((entry) => (
          <DropdownMenuItem key={entry.id} aria-current={entry.lit ? "page" : undefined} onClick={entry.onSelect}>
            <span className="flex">{entry.icon}</span>
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            <Count entry={entry} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Row({ fixed, project, fold }: { fixed: Entry[]; project: Entry[]; fold: DockFold }) {
  const button = (entry: Entry) => <DockButton key={entry.id} entry={entry} fold={fold} />;
  return (
    <>
      {fixed.map(button)}
      {project.length > 0 && (
        <>
          {separator}
          {fold === "menu" ? (
            <StudioMenu entries={project} />
          ) : (
            project.map((entry, index) => (
              <Fragment key={entry.id}>
                {fold === "full" && entry.step && project[index - 1]?.step && (
                  <ChevronRight aria-hidden className="size-3 shrink-0 self-center text-faint-foreground" />
                )}
                {button(entry)}
              </Fragment>
            ))
          )}
        </>
      )}
    </>
  );
}

/** Arrows walk the dock; Tab walks it too. */
function onKeyDown(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-dock-row] button")];
  const from = buttons.indexOf(event.target as HTMLButtonElement);
  if (from === -1) return;
  event.preventDefault();
  buttons[(from + step + buttons.length) % buttons.length]!.focus();
}

/**
 * The room the dock has, how wide it would be, and how far to push it so that
 * it stands in the middle of the bar, whatever the two sides weigh.
 */
function useDockRoom() {
  const box = useRef<HTMLElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const compact = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState({ room: 0, full: 0, compact: 0, shift: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      const at = box.current;
      const bar = at?.parentElement?.getBoundingClientRect();
      const room = at?.clientWidth ?? 0;
      const drawn = row.current?.offsetWidth ?? 0;
      const middle = at && bar ? bar.left + bar.width / 2 - at.getBoundingClientRect().left : 0;
      const next = {
        room,
        full: full.current?.offsetWidth ?? 0,
        compact: compact.current?.offsetWidth ?? 0,
        shift: Math.round(Math.max(0, Math.min(middle - drawn / 2, room - drawn))),
      };
      setSizes((was) =>
        was.room === next.room && was.full === next.full && was.compact === next.compact && was.shift === next.shift
          ? was
          : next,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    for (const element of [box.current, box.current?.parentElement, full.current, compact.current, row.current]) {
      if (element) watch.observe(element);
    }
    return () => watch.disconnect();
  }, []);
  return { box, full, compact, row, sizes };
}

export interface DockProps {
  /** The studios of the project in view; null without a pipeline. */
  studios: readonly Studio[] | null;
  lit: LitEntry;
  /** What waits in the Inbox. */
  count: number | undefined;
  /** The Issues page of the trackers; null while none is connected. */
  issues?: { label: string; count?: number; countLabel?: string; onSelect: () => void } | null;
  /** The automations page; absent for who may not see it. */
  automations?: { label: string; onSelect: () => void } | null;
  onHome: () => void;
  onInbox: () => void;
  onFactory: () => void;
  onPipeline: () => void;
  onStudio: (studio: Studio) => void;
}

export function StudioDock({ studios, lit, count, issues, automations, onHome, onInbox, onFactory, onPipeline, onStudio }: DockProps) {
  const { t } = useT("window");
  const fixed: Entry[] = [
    plain("home", t(($) => $.modes.home), House, lit === "home", onHome),
    { ...plain("inbox", t(($) => $.modes.pilot), Inbox, lit === "inbox", onInbox), count, asks: true },
  ];
  if (issues) {
    fixed.push({
      ...plain("issues", issues.label, CircleDot, lit === "issues", issues.onSelect),
      count: issues.count,
      countLabel: issues.countLabel,
    });
  }
  if (automations) fixed.push(plain("automations", automations.label, Repeat, lit === "automations", automations.onSelect));
  const project: Entry[] = studios
    ? [
        plain("pipeline", t(($) => $.studio.pipeline), Columns3, lit === "pipeline", onPipeline),
        ...studios.map((studio) => ({
          id: `studio:${studio.key}`,
          label: studio.label,
          icon: studioIcon(studio),
          lit: typeof lit === "object" && lit?.studio === studio.key,
          step: true,
          color: studio.color,
          tone: studioTone(studio),
          count: studio.total,
          countLabel: t(($) => $.studio.tasks_in, { count: studio.total }),
          onSelect: () => onStudio(studio),
        })),
      ]
    : [];
  // Without a pipeline the factory is one more fixed entry, not part of a chain.
  if (!studios) fixed.push(plain("factory", t(($) => $.modes.tasks), Workflow, lit === "factory", onFactory));

  const { box, full, compact, row, sizes } = useDockRoom();
  const asked = foldOf(sizes.room, sizes.full, sizes.compact);
  // Without studios there is nothing to put behind one button.
  const fold: DockFold = asked === "menu" && !studios ? "compact" : asked;

  const ruler = "invisible pointer-events-none absolute top-0 left-0 flex h-full w-max items-stretch";
  return (
    <nav
      ref={box}
      aria-label={t(($) => $.studio.dock)}
      data-slot="studio-dock"
      data-fold={fold}
      onKeyDown={onKeyDown}
      className="relative flex h-full min-w-0 flex-1 overflow-hidden"
    >
      {/* Out of the tab order, of the accessibility tree and of what the place reads. */}
      <div ref={full} aria-hidden inert data-through className={ruler}>
        <Row fixed={fixed} project={project} fold="full" />
      </div>
      <div ref={compact} aria-hidden inert data-through className={ruler}>
        <Row fixed={fixed} project={project} fold="compact" />
      </div>
      <div ref={row} data-dock-row className="flex h-full w-max shrink-0 items-stretch" style={{ marginLeft: sizes.shift }}>
        <Row fixed={fixed} project={project} fold={fold} />
      </div>
    </nav>
  );
}
