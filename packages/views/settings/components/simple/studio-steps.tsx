"use client";

/**
 * What the Studio frame shows under "Studios and steps": the chain of the
 * project in view, how its tasks can begin, then the ways to what every task
 * shares. The steps themselves are changed in the workflow's own editor.
 */

import { useQuery } from "@tanstack/react-query";
import { pathSteps } from "@multica/core/factory/tracks";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow } from "@multica/core/types";
import { ListTree, Tags, Zap } from "@multica/ui/icons";
import { StepGlyph } from "../../../factory/step-glyph";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";
import { StudioLine, StudioSection } from "../../../window/studio/lines";
import { useProjectStudios } from "../../../window/studio/use-studios";
import { useWindowHost } from "../../../window/window-host";
import { settingsHref } from "../settings-navigation";
import { FactoryDoor } from "./doors";

export function StudioSteps() {
  const { t } = useT("settings");
  const { t: tFactory } = useT("factory");
  const { t: tDossier } = useT("dossier");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { pathname, searchParams } = useNavigation();
  const projectId = useWindowHost()?.projectId ?? null;
  const shown = useProjectStudios(wsId, projectId);
  const { data: projects } = useQuery(projectListOptions(wsId));
  const { data } = useQuery(issueWorkflowListOptions(wsId));
  const { categoryOf } = useIssueStatuses(wsId);
  const workflowOf = (id: string) => (data as FactoryWorkflow[] | undefined)?.find((workflow) => workflow.id === id);
  const project = projects?.find((entry) => entry.id === shown?.projectId);

  const chain = (shown?.studios ?? []).flatMap((studio) => {
    const workflow = workflowOf(studio.workflowId);
    return workflow ? [{ studio, workflow }] : [];
  });
  const starts = chain.filter(({ workflow }) => !!workflow.starting_points?.length);
  // What a task goes through, without where it ends or stands aside.
  const stepsOf = (workflow: FactoryWorkflow) => pathSteps(workflow).filter((step) => !["done", "closed"].includes(categoryOf(step.status_key))).length;
  const editorOf = (workflowId: string) =>
    `${paths.factory()}?${new URLSearchParams({ project: shown?.projectId ?? "", factory: workflowId, edit: "1" })}`;
  const settings = (page: string) => settingsHref(pathname, searchParams, page);

  return (
    <div className="space-y-5.5">
      {project && chain.length > 0 ? (
        <StudioSection title={t(($) => $.sections.studio.chain, { project: project.title })} anchor="factory-steps">
          {chain.map(({ studio, workflow }) => (
            <StudioLine
              key={studio.key}
              icon={
                <StepGlyph
                  statusKey={studio.key}
                  status={{ name: studio.label, category: studio.category, icon: studio.icon, color: studio.hex, missing: !studio.known }}
                />
              }
              label={studio.label}
              hint={tFactory(($) => $.map.steps, { count: stepsOf(workflow) })}
              href={editorOf(workflow.id)}
            />
          ))}
        </StudioSection>
      ) : (
        <FactoryDoor />
      )}
      {starts.length > 0 && (
        <StudioSection title={tDossier(($) => $.editor.title)}>
          {starts.map(({ studio, workflow }) => (
            <StudioLine
              key={studio.key}
              icon={<ListTree aria-hidden />}
              label={studio.label}
              hint={t(($) => $.sections.studio.starts_hint)}
              value={t(($) => $.sections.studio.starts_count, { count: workflow.starting_points!.length })}
              href={editorOf(workflow.id)}
            />
          ))}
        </StudioSection>
      )}
      <StudioSection title={t(($) => $.sections.title.tasks)}>
        <StudioLine icon={<Tags aria-hidden />} label={t(($) => $.sections.studio.labels)} href={settings("taxonomy")} />
        <StudioLine icon={<Zap aria-hidden />} label={t(($) => $.page.tabs.quick_actions)} href={settings("quick-actions")} />
      </StudioSection>
    </div>
  );
}
