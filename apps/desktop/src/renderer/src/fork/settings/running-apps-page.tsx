import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatBytes } from "@multica/views/common/format-bytes";
import { useTimeAgo, useT } from "@multica/views/i18n";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "@multica/views/settings";
import { RUN_IDLE_MINUTES } from "@shared/fork-settings";
import { useDelayName } from "../shared/delay-name";
import { ConfirmButton } from "./confirm-button";
import { ChoiceRow, SwitchRow } from "./rows";

const KEPT_KEY = ["fork", "runs-kept"] as const;

export default function RunningAppsPage() {
  const qc = useQueryClient();
  const { t } = useT("workbench");
  const delayName = useDelayName();
  const timeAgo = useTimeAgo();
  const api = window.desktopAPI.forkWorkbench.runs;
  const { data: kept } = useQuery({ queryKey: KEPT_KEY, queryFn: () => api.kept(), staleTime: 0 });
  return (
    <SettingsTab
      title={t(($) => $.settings.apps)}
      description={t(($) => $.settings.apps_hint)}
      scope="device"
    >
      <SettingsSection>
        <SettingsCard>
          <SwitchRow
            setting="openRuns"
            anchor="open-ready"
            label={t(($) => $.settings.open_ready)}
            description={t(($) => $.settings.open_ready_hint)}
          />
          <ChoiceRow
            setting="runIdleMinutes"
            anchor="idle"
            label={t(($) => $.settings.idle)}
            description={t(($) => $.settings.idle_hint)}
            options={RUN_IDLE_MINUTES.map((value) => ({
              value,
              label: value ? t(($) => $.settings.after, { delay: delayName(value * 60) }) : t(($) => $.settings.never),
            }))}
          />
          <SwitchRow
            setting="hideTestServers"
            anchor="test-servers"
            label={t(($) => $.settings.test_servers)}
            description={t(($) => $.settings.test_servers_hint)}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        title={t(($) => $.settings.kept)}
        description={t(($) => $.settings.kept_hint)}
        anchor="kept"
      >
        <SettingsCard>
          {kept?.length ? (
            kept.map((run) => (
              <SettingsRow
                key={run.name}
                label={run.label}
                description={
                  run.inUse
                    ? t(($) => $.settings.kept_running, { size: formatBytes(run.bytes) })
                    : t(($) => $.settings.kept_used, {
                        size: formatBytes(run.bytes),
                        when: timeAgo(new Date(run.usedAt).toISOString()),
                      })
                }
              >
                <ConfirmButton
                  label={t(($) => $.common.delete)}
                  name={t(($) => $.common.delete_name, { name: run.label })}
                  title={t(($) => $.common.delete_ask, { name: run.label })}
                  description={t(($) => $.settings.kept_delete_hint)}
                  disabled={run.inUse}
                  onConfirm={async () => {
                    await api.remove(run.name);
                    await qc.invalidateQueries({ queryKey: KEPT_KEY });
                  }}
                />
              </SettingsRow>
            ))
          ) : (
            <p className="px-4 py-3 text-label text-muted-foreground">{kept ? t(($) => $.common.nothing_yet) : t(($) => $.settings.counting)}</p>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}
