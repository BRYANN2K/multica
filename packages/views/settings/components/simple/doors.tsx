"use client";

/**
 * The parts of a section that are not a page of before: doors to another place,
 * the repositories project by project, and the library of statuses.
 */

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueWorkflows } from "@multica/core/issue-workflows";
import { useModalStore } from "@multica/core/modals";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects/queries";
import { projectResourcesOptions } from "@multica/core/projects";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import type { Project, ProjectResource } from "@multica/core/types";
import { memberListOptions, skillListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { ChevronRight } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { useT } from "../../../i18n";
import { AppLink } from "../../../navigation";
import { ProjectIcon } from "../../../projects/components/project-icon";
import { countRuntimeMachines } from "../../../runtimes/components/runtime-machines";
import { IssueStatusesTab } from "../issue-statuses-tab";
import { SETTINGS_ANCHOR_ATTR, SettingsCard, SettingsRow, SettingsSection } from "../settings-layout";

const DOOR_ROW =
  "flex min-h-14 w-full min-w-0 scroll-mt-6 cursor-pointer items-center gap-4 px-4 py-3 text-left outline-none transition-colors duration-100 ease-ui-out first:rounded-t-2xl last:rounded-b-2xl hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none data-[flash=true]:bg-surface-selected";

/** A whole line that leads somewhere: its name, and what is behind it. */
export function DoorRow({
  anchor,
  label,
  line,
  href,
  onOpen,
}: {
  anchor?: string;
  label: ReactNode;
  line: string;
  href?: string;
  onOpen?: () => void;
}) {
  const marks = { "data-settings-row": "", ...(anchor ? { [SETTINGS_ANCHOR_ATTR]: anchor } : {}) };
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-label font-medium leading-5 text-foreground">{label}</span>
        <span className="mt-0.5 block truncate text-caption leading-4 text-muted-foreground" title={line}>
          {line}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </>
  );
  return href ? (
    <AppLink href={href} className={DOOR_ROW} {...marks}>
      {content}
    </AppLink>
  ) : (
    <button type="button" className={DOOR_ROW} onClick={onOpen} {...marks}>
      {content}
    </button>
  );
}

function DoorCard({ children }: { children: ReactNode }) {
  return (
    <SettingsSection>
      <SettingsCard>{children}</SettingsCard>
    </SettingsSection>
  );
}

/** Squads and guests, with how many there are once known. */
export function PeopleDoors({ guestsHref }: { guestsHref: string | null }) {
  const { t } = useT("settings");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const squads = useQuery(squadListOptions(wsId)).data?.filter((squad) => !squad.archived_at).length;
  const members = useQuery({ ...memberListOptions(wsId), enabled: !!wsId && !!guestsHref }).data;
  const guests = members?.filter((member) => member.role === "guest").length;
  return (
    <DoorCard>
      <DoorRow
        anchor="squads"
        label={t(($) => $.sections.door.squads)}
        line={squads ? t(($) => $.sections.door.squads_count, { count: squads }) : t(($) => $.sections.door.squads_hint)}
        href={paths.squads()}
      />
      {guestsHref ? (
        <DoorRow
          anchor="guests"
          label={t(($) => $.sections.door.guests)}
          line={guests ? t(($) => $.sections.door.guests_count, { count: guests }) : t(($) => $.sections.door.guests_hint)}
          href={guestsHref}
        />
      ) : null}
    </DoorCard>
  );
}

/** Machines and skills, counted as their own pages count them. */
export function MachineDoors() {
  const { t } = useT("settings");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const runtimes = useQuery(runtimeListOptions(wsId)).data ?? [];
  const skills = useQuery(skillListOptions(wsId)).data?.length;
  const all = countRuntimeMachines(runtimes);
  const offline = all - countRuntimeMachines(runtimes.filter((runtime) => runtime.status === "online"));
  const counted = t(($) => $.sections.door.machines_count, { count: all });
  const machines = !all
    ? t(($) => $.sections.door.machines_hint)
    : offline
      ? t(($) => $.sections.door.machines_line, {
          machines: counted,
          offline: t(($) => $.sections.door.machines_offline, { count: offline }),
        })
      : counted;
  return (
    <DoorCard>
      <DoorRow anchor="machines" label={t(($) => $.sections.door.machines)} line={machines} href={paths.runtimes()} />
      <DoorRow
        anchor="skills"
        label={t(($) => $.sections.door.skills)}
        line={skills ? t(($) => $.sections.door.skills_count, { count: skills }) : t(($) => $.sections.door.skills_hint)}
        href={paths.skills()}
      />
    </DoorCard>
  );
}

export function AppsDoor() {
  const { t } = useT("settings");
  const paths = useWorkspacePaths();
  return (
    <DoorCard>
      <DoorRow
        anchor="apps"
        label={t(($) => $.sections.door.apps)}
        line={t(($) => $.sections.door.apps_hint)}
        href={paths.apps()}
      />
    </DoorCard>
  );
}

const FIRST_PROJECTS = 6;
const FILTER_FROM = 8;

/** The last part of a repository's address, as people name it. */
export function repositoryName(resource: ProjectResource): string | null {
  const ref = resource.resource_ref as { url?: unknown; local_path?: unknown; label?: unknown };
  if (resource.resource_type === "github_repo") {
    return typeof ref.url === "string" ? ref.url.replace(/\.git$/, "").replace(/^.*[:/]([^/:]+\/[^/]+)$/, "$1") : null;
  }
  if (resource.resource_type === "local_directory") {
    const name = resource.label || ref.label;
    if (typeof name === "string" && name) return name;
    return typeof ref.local_path === "string" ? ref.local_path : null;
  }
  return null;
}

function ProjectRepositories({ wsId, project }: { wsId: string; project: Project }) {
  const { t } = useT("settings");
  const { data, isPending, isError } = useQuery(projectResourcesOptions(wsId, project.id));
  const names = (data ?? []).map(repositoryName).filter((name): name is string => !!name);
  const summary = isPending
    ? "…"
    : isError
      ? t(($) => $.sections.repos.failed)
      : names.length
        ? names.join(", ")
        : t(($) => $.sections.repos.none);
  return (
    <DoorRow
      label={
        <span className="inline-flex max-w-full min-w-0 items-center gap-2 align-bottom">
          <ProjectIcon project={project} />
          <span className="min-w-0 truncate">{project.title}</span>
        </span>
      }
      line={summary}
      onOpen={() => useModalStore.getState().open("project-settings", { project_id: project.id })}
    />
  );
}

/** Repositories belong to projects: each line leads to its project's settings. */
export function ProjectReposList() {
  const { t } = useT("settings");
  const wsId = useWorkspaceId();
  const { data, isPending, isError, refetch } = useQuery(projectListOptions(wsId));
  const [filter, setFilter] = useState("");
  const [all, setAll] = useState(false);
  const projects = useMemo(() => (data ?? []).filter((project) => !project.archived_at), [data]);
  const wanted = filter.trim().toLocaleLowerCase();
  const found = wanted ? projects.filter((project) => project.title.toLocaleLowerCase().includes(wanted)) : projects;
  const shown = all ? found : found.slice(0, FIRST_PROJECTS);

  return (
    <SettingsSection anchor="project-repositories" title={t(($) => $.sections.block.repos)}>
      {projects.length >= FILTER_FROM ? (
        <Input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t(($) => $.sections.repos.filter)}
          aria-label={t(($) => $.sections.repos.filter)}
        />
      ) : null}
      <SettingsCard>
        {isPending ? (
          <SettingsRow label="…">{null}</SettingsRow>
        ) : isError ? (
          <SettingsRow label={t(($) => $.sections.repos.failed)}>
            <Button size="xs" variant="outline" onClick={() => void refetch()}>
              {t(($) => $.sections.repos.retry)}
            </Button>
          </SettingsRow>
        ) : found.length === 0 ? (
          <SettingsRow label={t(($) => $.sections.repos.empty)}>{null}</SettingsRow>
        ) : (
          shown.map((project) => <ProjectRepositories key={project.id} wsId={wsId} project={project} />)
        )}
      </SettingsCard>
      {found.length > shown.length ? (
        <Button size="xs" variant="ghost" onClick={() => setAll(true)}>
          {t(($) => $.sections.repos.more, { count: found.length - shown.length })}
        </Button>
      ) : null}
    </SettingsSection>
  );
}

/** The statuses the factory's steps are picked from, as on the page of before. */
export function StatusLibrary() {
  const { t } = useT("issues");
  const wsId = useWorkspaceId();
  const { workflows } = useIssueWorkflows(wsId);
  const usage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const workflow of workflows) {
      if (workflow.is_default) continue;
      for (const step of workflow.steps) counts.set(step.status_key, (counts.get(step.status_key) ?? 0) + 1);
    }
    return (key: string) => counts.get(key) ?? 0;
  }, [workflows]);
  // The fold above already names it.
  return (
    <div className="[&>section>h3]:sr-only">
      <IssueStatusesTab embedded={{ title: t(($) => $.workflows.settings.statuses_title) }} workflowUsage={usage} />
    </div>
  );
}

/** The way to the factory editor, where steps are changed. */
export function FactoryDoor() {
  const { t } = useT("settings");
  const paths = useWorkspacePaths();
  return (
    <DoorCard>
      <DoorRow
        anchor="factory-steps"
        label={t(($) => $.sections.door.factory)}
        line={t(($) => $.sections.door.factory_hint)}
        href={`${paths.factory()}?edit=1`}
      />
    </DoorCard>
  );
}
