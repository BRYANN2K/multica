"use client";

/**
 * A factory no project follows takes no task: it says so, and a project is
 * chosen from here instead of from the project's own menu.
 */

import { useEffect, useState } from "react";
import { useAuthStore } from "@multica/core/auth";
import { useModalStore } from "@multica/core/modals";
import type { FactoryWorkflow, Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../i18n";
import { useWorkflowPermissions } from "../workflows/permissions";
import { useProjectWorkflowSwitch } from "../workflows/project-workflow-row";
import { FactorySelect } from "./select";

export function LinkProject({ workflow, projects }: { workflow: FactoryWorkflow; projects: readonly Project[] }) {
  const { t } = useT("factory");
  const me = useAuthStore((s) => s.user?.id);
  const { isAdmin } = useWorkflowPermissions();
  const [picked, setPicked] = useState<{ id: string; round: number } | null>(null);
  const mine = projects.filter((p) => isAdmin || (p.lead_type === "member" && p.lead_id === me));
  const project = mine.find((p) => p.id === picked?.id);

  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-surface-border bg-warning/10 px-5 py-1.5 text-caption">
      <span className="min-w-0">{t(($) => $.link.none)}</span>
      {mine.length > 0 ? (
        <FactorySelect
          label={t(($) => $.link.choose)}
          value=""
          onChange={(id) => id && setPicked((was) => ({ id, round: (was?.round ?? 0) + 1 }))}
          options={[{ value: "", label: t(($) => $.link.choose) }, ...mine.map((p) => ({ value: p.id, label: p.title }))]}
          className="max-w-56"
        />
      ) : projects.length === 0 ? (
        <Button size="xs" variant="outline" onClick={() => useModalStore.getState().open("create-project")}>
          {t(($) => $.link.create)}
        </Button>
      ) : (
        <span className="text-muted-foreground">{t(($) => $.link.not_allowed)}</span>
      )}
      {project && <Switch key={picked!.round} project={project} workflow={workflow} />}
    </div>
  );
}

/** The project's own switch, with its mapping of the statuses that do not exist here. */
function Switch({ project, workflow }: { project: Project; workflow: FactoryWorkflow }) {
  const { choose, dialog } = useProjectWorkflowSwitch(project);
  useEffect(() => {
    void choose(workflow);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{dialog}</>;
}
