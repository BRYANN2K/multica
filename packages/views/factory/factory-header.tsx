"use client";

/**
 * The one header of the factory page: which factory, how it is shown, which
 * project, then what can be done. It does not move between the map, the board
 * and the list. Narrower, the less used actions fold into one menu.
 */

import { useLayoutEffect, useState, type ReactNode } from "react";
import { useModalStore } from "@multica/core/modals";
import type { FactoryLayout } from "@multica/core/factory-ui";
import type { FactoryWorkflow, Project, StartingPoint } from "@multica/core/types";
import { resolveProjectWorkflow } from "@multica/core/issue-workflows";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Check, ChevronDown, Gauge, MoreHorizontal, Pencil, Plus, Settings } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { SegmentedToggle } from "../common/segmented-toggle";
import { PrepareVersionButton } from "../delivery/version/version-facts";
import { useT } from "../i18n";
import { PropertyPicker, PickerItem } from "../issues/components/pickers/property-picker";
import { matchesPinyin } from "../editor/extensions/pinyin-match";
import { ProjectIcon } from "../projects/components/project-icon";
import { StartingGlyph } from "./starting-glyph";
import { useElementWidth } from "./use-width";

const LAYOUTS = ["map", "board", "list"] as const;
/** Past this many, the project list can be searched. */
const SEARCH_FROM = 8;
/** Below these widths of the header: the edit label shortens, measures and edit fold, words become icons. */
export const HEADER_FULL = 1160;
export const HEADER_FOLDED = 960;
export const HEADER_ICONS = 800;

export interface FactoryHeaderProps {
  lead?: ReactNode;
  factories: readonly FactoryWorkflow[];
  /** Undefined shows every factory. */
  factory: FactoryWorkflow | undefined;
  onFactory: (workflowId: string) => void;
  onAllFactories: () => void;
  onNewFactory?: () => void;
  /** Null while another page of the factory is shown, the measures. */
  layout: FactoryLayout | null;
  onLayout: (layout: FactoryLayout) => void;
  projects: readonly Project[];
  project: Project | undefined;
  onProject: (projectId: string | null) => void;
  /** Receives the place for Filter and Display. */
  controls: (node: HTMLDivElement | null) => void;
  measuring: boolean;
  onMeasures: () => void;
  onEdit?: () => void;
  /** The factory's way to look at a whole area, under the name it gave it. */
  audit?: StartingPoint;
  onAudit?: () => void;
  onNewTask?: () => void;
  newTaskDisabled?: boolean;
  /** Told when words no longer fit. */
  onCompact: (compact: boolean) => void;
}

function FactoryMenu({ factories, factory, onFactory, onAllFactories, onNewFactory }: Pick<FactoryHeaderProps, "factories" | "factory" | "onFactory" | "onAllFactories" | "onNewFactory">) {
  const { t } = useT("factory");
  const name = factory?.name ?? t(($) => $.header.all_factories);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button type="button" aria-label={t(($) => $.header.switch_named, { name })} className="flex min-w-0 max-w-52 shrink items-center gap-1 rounded-md px-1.5 py-1 text-body font-semibold hover:bg-accent">
            <span dir="auto" className="truncate" title={name}>{name}</span>
            <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        }
      />
      <DropdownMenuContent align="start" className="max-h-96 w-64 overflow-y-auto">
        <DropdownMenuItem onClick={onAllFactories} aria-current={factory ? undefined : "true"}>
          <span className="flex-1">{t(($) => $.header.all_factories)}</span>
          {!factory && <Check aria-hidden className="size-3.5" />}
        </DropdownMenuItem>
        {onNewFactory && (
          <DropdownMenuItem onClick={onNewFactory}>
            <Plus aria-hidden className="size-3.5" />
            {t(($) => $.header.new_factory)}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {factories.map((w) => (
          <DropdownMenuItem key={w.id} onClick={() => onFactory(w.id)} aria-current={w.id === factory?.id ? "true" : undefined}>
            <span dir="auto" className="min-w-0 flex-1 truncate">{w.name}</span>
            {w.id === factory?.id && <Check aria-hidden className="size-3.5 shrink-0" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProjectFilter({ factories, factory, projects, project, onProject }: Pick<FactoryHeaderProps, "factories" | "factory" | "projects" | "project" | "onProject">) {
  const { t } = useT("factory");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const factoryOf = (p: Project) => resolveProjectWorkflow(factories, p);
  const here = (p: Project) => !factory || factoryOf(p)?.id === factory.id;
  const found = projects
    .filter((p) => !wanted || p.title.toLowerCase().includes(wanted) || matchesPinyin(p.title, wanted))
    // This factory's projects first: the others change the factory shown.
    .sort((a, b) => Number(here(b)) - Number(here(a)));
  const choose = (id: string | null) => {
    onProject(id);
    setOpen(false);
  };
  return (
    <PropertyPicker
      open={open}
      onOpenChange={setOpen}
      align="end"
      width="w-72"
      searchable={projects.length > SEARCH_FROM}
      onSearchChange={setQuery}
      triggerRender={
        <Button variant="outline" size="sm" aria-label={t(($) => $.header.filter_project, { name: project?.title ?? t(($) => $.header.all_projects) })} className={cn("w-40 min-w-20 shrink justify-start", !project && "text-muted-foreground")} />
      }
      trigger={
        <>
          {project && <ProjectIcon project={project} size="sm" />}
          <span dir="auto" className="min-w-0 flex-1 truncate text-left" title={project?.title}>{project?.title ?? t(($) => $.header.all_projects)}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        </>
      }
    >
      <PickerItem emptyValue selected={!project} onClick={() => choose(null)}>
        {t(($) => $.header.all_projects)}
      </PickerItem>
      {found.map((p) => (
        <PickerItem key={p.id} selected={p.id === project?.id} onClick={() => choose(p.id)}>
          <ProjectIcon project={p} size="sm" />
          <span dir="auto" className="min-w-0 flex-1 truncate">{p.title}</span>
          {!here(p) && <span className="max-w-24 shrink-0 truncate text-caption text-muted-foreground">{factoryOf(p)?.name}</span>}
        </PickerItem>
      ))}
      {found.length === 0 && wanted && <p className="px-2 py-3 text-center text-caption text-muted-foreground">{t(($) => $.header.no_project)}</p>}
    </PropertyPicker>
  );
}

export function FactoryHeader(props: FactoryHeaderProps) {
  const { layout, onLayout, factory, project, measuring, onMeasures, onEdit, audit, onAudit, onNewTask, newTaskDisabled, onCompact, controls } = props;
  const { t } = useT("factory");
  const [measure, width] = useElementWidth();
  const known = width > 0;
  const folded = known && width < HEADER_FOLDED;
  const icons = known && width < HEADER_ICONS;
  // Before paint, so Filter and Display never show the wrong way first.
  useLayoutEffect(() => onCompact(icons), [icons, onCompact]);

  return (
    <header ref={measure} data-slot="factory-header" className="flex h-12 shrink-0 items-center gap-2 border-b border-surface-border px-4">
      {props.lead}
      <FactoryMenu {...props} />
      <div role="group" aria-label={t(($) => $.views.label)} className="shrink-0">
        <SegmentedToggle
          value={(layout ?? "") as FactoryLayout}
          onChange={onLayout}
          onReselect={() => layout && onLayout(layout)}
          options={LAYOUTS.map((key) => [key, t(($) => $.views[key])] as const)}
        />
      </div>
      <div className="ml-auto flex min-w-0 items-center justify-end gap-1">
        {/* Left of the filter, so choosing a project does not move it. */}
        {project && (
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t(($) => $.header.project_settings, { name: project.title })}
            tooltipSide="bottom"
            className="shrink-0 text-muted-foreground"
            onClick={() => useModalStore.getState().open("project-settings", { project_id: project.id })}
          >
            <Settings />
          </IconButton>
        )}
        {props.projects.length > 0 && <ProjectFilter {...props} />}
        <div ref={controls} className="flex shrink-0 items-center gap-1" />
        {folded ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<IconButton variant={measuring ? "secondary" : "ghost"} size="icon-sm" label={t(($) => $.header.more)} />}>
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-52">
              <DropdownMenuItem onClick={onMeasures} aria-current={measuring ? "true" : undefined}>
                <Gauge aria-hidden className="size-3.5" />
                <span className="flex-1">{t(($) => $.header.measures)}</span>
                {measuring && <Check aria-hidden className="size-3.5" />}
              </DropdownMenuItem>
              {onEdit && (
                <DropdownMenuItem onClick={onEdit}>
                  <Pencil aria-hidden className="size-3.5" />
                  {t(($) => $.header.edit)}
                </DropdownMenuItem>
              )}
              {audit && onAudit && (
                <DropdownMenuItem disabled={newTaskDisabled} onClick={onAudit}>
                  <StartingGlyph point={audit} className="size-3.5" />
                  <span dir="auto" className="max-w-52 truncate">{audit.name}</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <>
            <Button variant={measuring ? "secondary" : "ghost"} size="sm" className="shrink-0" aria-pressed={measuring} onClick={onMeasures}>
              <Gauge aria-hidden />
              {t(($) => $.header.measures)}
            </Button>
            {onEdit && (
              <Button variant="ghost" size="sm" className="shrink-0" aria-label={t(($) => $.header.edit)} onClick={onEdit}>
                <Pencil aria-hidden />
                {known && width < HEADER_FULL ? t(($) => $.header.edit_short) : t(($) => $.header.edit)}
              </Button>
            )}
            {audit && onAudit && (
              <Button variant="outline" size="sm" className="max-w-40 min-w-0 shrink" title={audit.name} disabled={newTaskDisabled} onClick={onAudit}>
                <StartingGlyph point={audit} className="size-3.5" />
                <span dir="auto" className="truncate">{audit.name}</span>
              </Button>
            )}
          </>
        )}
        <PrepareVersionButton projectId={project?.id} workflowId={factory?.id} />
        {onNewTask &&
          (icons ? (
            <IconButton size="icon-sm" label={t(($) => $.header.new_task)} disabled={newTaskDisabled} onClick={onNewTask}>
              <Plus />
            </IconButton>
          ) : (
            <Button size="sm" className="shrink-0" disabled={newTaskDisabled} onClick={onNewTask}>
              <Plus aria-hidden />
              {t(($) => $.header.new_task)}
            </Button>
          ))}
      </div>
    </header>
  );
}
