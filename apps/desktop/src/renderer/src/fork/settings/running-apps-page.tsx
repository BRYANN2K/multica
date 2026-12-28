import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatBytes } from "@multica/views/common/format-bytes";
import { useTimeAgo } from "@multica/views/i18n";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "@multica/views/settings";
import { RUN_IDLE_MINUTES } from "@shared/fork-settings";
import { ConfirmButton } from "./confirm-button";
import { ChoiceRow, SwitchRow } from "./rows";

const KEPT_KEY = ["fork", "runs-kept"] as const;

function idleLabel(minutes: number): string {
  if (minutes === 0) return "Never";
  if (minutes < 60) return `After ${minutes} minutes`;
  return minutes === 60 ? "After 1 hour" : `After ${minutes / 60} hours`;
}

export default function RunningAppsPage() {
  const qc = useQueryClient();
  const timeAgo = useTimeAgo();
  const api = window.desktopAPI.forkWorkbench.runs;
  const { data: kept } = useQuery({ queryKey: KEPT_KEY, queryFn: () => api.kept(), staleTime: 0 });
  return (
    <SettingsTab
      title="Running apps"
      description="Run, on an issue, starts the app of a pull request with its own ports and data."
      scope="device"
    >
      <SettingsSection>
        <SettingsCard>
          <SwitchRow
            setting="openRuns"
            anchor="open-ready"
            label="Open an app when it is ready"
            description="If you are still on the issue."
          />
          <ChoiceRow
            setting="runIdleMinutes"
            anchor="idle"
            label="Stop an app nobody looks at"
            description="Counted from the moment no tab shows it. Closing Multica stops them all."
            options={RUN_IDLE_MINUTES.map((value) => ({ value, label: idleLabel(value) }))}
          />
          <SwitchRow
            setting="hideTestServers"
            anchor="test-servers"
            label="Hide test servers"
            description="Servers agents start for a moment fold under one line in Environments."
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        title="Kept on this Mac"
        description="Code and data stay for the next Run. They are deleted after a week without one."
        anchor="kept"
      >
        <SettingsCard>
          {kept?.length ? (
            kept.map((run) => (
              <SettingsRow
                key={run.name}
                label={run.label}
                description={`${formatBytes(run.bytes)}, ${run.inUse ? "running" : timeAgo(new Date(run.usedAt).toISOString())}`}
              >
                <ConfirmButton
                  label="Delete"
                  name={`Delete ${run.label}`}
                  title={`Delete ${run.label}?`}
                  description="Its code and the data you made in it are deleted. Run starts it again from nothing."
                  disabled={run.inUse}
                  onConfirm={async () => {
                    await api.remove(run.name);
                    await qc.invalidateQueries({ queryKey: KEPT_KEY });
                  }}
                />
              </SettingsRow>
            ))
          ) : (
            <p className="px-4 py-3 text-label text-muted-foreground">{kept ? "Nothing yet." : "Counting"}</p>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}
