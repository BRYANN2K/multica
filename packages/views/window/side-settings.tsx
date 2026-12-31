"use client";

// What the side list shows and how many, as rows a settings page can mount.

import { useWorkspaceId } from "@multica/core/hooks";
import { useV1SidebarPrefs } from "@multica/core/navigation";
import { SIDE_AGENT_LIMITS, SIDE_TASK_LIMITS, useSideListStore } from "@multica/core/window";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../i18n";
import { useV1SidebarEdits } from "../layout/use-v1-sidebar-edits";
import { SettingsRow } from "../settings/components/settings-layout";

function Count({ label, value, options, onChange }: { label: string; value: number; options: readonly number[]; onChange: (n: number) => void }) {
  return (
    <SettingsRow label={label}>
      <Select items={options.map((n) => ({ value: String(n), label: String(n) }))} value={String(value)} onValueChange={(next) => next && onChange(Number(next))}>
        <SelectTrigger size="sm" aria-label={label} className="w-20">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((n) => (
            <SelectItem key={n} value={String(n)}>
              {n}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}

export function SideListSettings() {
  const { t } = useT("window");
  const { t: tPilot } = useT("pilot");
  const { t: tLayout } = useT("layout");
  const wsId = useWorkspaceId();
  const prefs = useV1SidebarPrefs(wsId);
  const edits = useV1SidebarEdits(wsId);
  const agentLimit = useSideListStore((s) => s.agentLimit);
  const setAgentLimit = useSideListStore((s) => s.setAgentLimit);
  const tasks = useSideListStore((s) => s.tasksPerProject);
  const setTasks = useSideListStore((s) => s.setTasksPerProject);
  const running = useSideListStore((s) => s.runningUnderProjects);
  const setRunning = useSideListStore((s) => s.setRunningUnderProjects);
  const shown: [string, boolean, (on: boolean) => void][] = [
    [tLayout(($) => $.sidebar.pinned_label), !prefs.hiddenSections.includes("pinned"), (on) => void edits.setSectionVisible("pinned", on)],
    [tPilot(($) => $.side.documents), prefs.showDocs, (on) => void edits.setTopItemVisible("docs", on)],
    [tPilot(($) => $.side.automations), prefs.showAutomation, (on) => void edits.setTopItemVisible("automation", on)],
  ];

  return (
    <>
      <Count label={t(($) => $.settings.agents_shown)} value={agentLimit} options={SIDE_AGENT_LIMITS} onChange={setAgentLimit} />
      <Count label={t(($) => $.settings.tasks_shown)} value={tasks} options={SIDE_TASK_LIMITS} onChange={setTasks} />
      <SettingsRow label={t(($) => $.settings.running_shown)}>
        <Switch aria-label={t(($) => $.settings.running_shown)} checked={running} onCheckedChange={setRunning} />
      </SettingsRow>
      {shown.map(([label, on, set]) => (
        <SettingsRow key={label} label={t(($) => $.settings.show, { name: label })}>
          <Switch aria-label={t(($) => $.settings.show, { name: label })} checked={on} onCheckedChange={set} />
        </SettingsRow>
      ))}
    </>
  );
}
