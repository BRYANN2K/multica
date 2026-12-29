"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Layers } from "@multica/ui/icons";
import { useWorkspaceId } from "@multica/core/hooks";
import { selectableProjects } from "@multica/core/projects";
import { projectListOptions } from "@multica/core/projects/queries";
import type { Project } from "@multica/core/types";
import { matchesPinyin } from "../../editor/extensions/pinyin-match";
import { PickerEmpty, PickerItem, PropertyPicker } from "../../issues/components/pickers/property-picker";
import { useT } from "../../i18n";
import { ProjectIcon } from "./project-icon";

export interface ProjectChoice {
  /** Null is the workspace itself, outside any project. */
  id: string | null;
  title: string;
  project?: Project;
  openTabs: number;
}

/** Outside any project first, then the ones with open tabs, then the others. */
export function useProjectChoices(openTabs: ReadonlyMap<string | null, number>): ProjectChoice[] {
  const { t } = useT("layout");
  const wsId = useWorkspaceId();
  const { data: projects } = useQuery(projectListOptions(wsId));
  const general = t(($) => $.project_tabs.general);
  const unnamed = t(($) => $.tab.project);
  return useMemo(() => {
    const byId = new Map(projects?.map((project) => [project.id, project]));
    const open = [...openTabs.keys()].filter((id): id is string => id !== null);
    const rest = selectableProjects(projects ?? []).filter((project) => !openTabs.has(project.id));
    return [
      { id: null, title: general, openTabs: openTabs.get(null) ?? 0 },
      ...[...open, ...rest.map((project) => project.id)].map((id) => ({
        id,
        title: byId.get(id)?.title ?? unnamed,
        project: byId.get(id),
        openTabs: openTabs.get(id) ?? 0,
      })),
    ];
  }, [projects, openTabs, general, unnamed]);
}

export function ProjectChoiceIcon({ choice }: { choice: ProjectChoice }) {
  return choice.id === null
    ? <Layers aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    : <ProjectIcon project={choice.project} size="sm" />;
}

/** Which project the open tabs are the ones of, and the way to another. */
export function ProjectSwitcher({ projectId, openTabs, onSelect }: {
  projectId: string | null;
  /** How many tabs each project has open. */
  openTabs: ReadonlyMap<string | null, number>;
  onSelect: (projectId: string | null) => void;
}) {
  const { t } = useT("layout");
  const { t: projectsT } = useT("projects");
  const choices = useProjectChoices(openTabs);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const current = choices.find((choice) => choice.id === projectId);
  if (!current || choices.length === 1) return null;

  const query = filter.trim().toLowerCase();
  const shown = choices.filter(({ title }) => title.toLowerCase().includes(query) || matchesPinyin(title, query));
  const label = t(($) => $.project_tabs.switch);

  return (
    <PropertyPicker
      open={open}
      onOpenChange={setOpen}
      width="w-64"
      align="start"
      searchable
      searchPlaceholder={projectsT(($) => $.picker.search_placeholder)}
      onSearchChange={setFilter}
      tooltip={label}
      triggerRender={
        <button
          type="button"
          aria-label={`${label}: ${current.title}`}
          data-project-switcher
          className="flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2 text-label font-medium text-foreground transition-colors outline-none hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring aria-expanded:bg-muted/50"
        />
      }
      trigger={
        <>
          <ProjectChoiceIcon choice={current} />
          <span className="max-w-32 truncate max-[60rem]:sr-only">{current.title}</span>
          <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-faint-foreground" />
        </>
      }
    >
      {shown.map((choice) => (
        <PickerItem
          key={choice.id ?? ""}
          selected={choice.id === projectId}
          truncationTooltip={choice.title}
          onClick={() => {
            setOpen(false);
            onSelect(choice.id);
          }}
        >
          <ProjectChoiceIcon choice={choice} />
          <span className="min-w-0 flex-1 truncate">{choice.title}</span>
          {choice.openTabs > 0 && (
            <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
              <span aria-hidden="true">{choice.openTabs}</span>
              <span className="sr-only">{t(($) => $.project_tabs.open, { count: choice.openTabs })}</span>
            </span>
          )}
        </PickerItem>
      ))}
      {shown.length === 0 && <PickerEmpty />}
    </PropertyPicker>
  );
}
