import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "@multica/views/settings";
import { useT } from "@multica/views/i18n";
import type { WorkbenchT } from "../shared/workbench-t";
import { ConfirmButton } from "./confirm-button";
import { ChoiceRow, SwitchRow } from "./rows";

const SITES_KEY = ["fork", "browser-sites"] as const;
const SHOWN = 4;

export function describeSites(t: WorkbenchT, sites: string[]): string {
  if (sites.length === 0) return t(($) => $.settings.sites_none);
  const shown = sites.slice(0, SHOWN).join(", ");
  const more = sites.length - SHOWN;
  return more > 0 ? t(($) => $.settings.sites_more, { sites: shown, count: more }) : shown;
}

export default function BrowserPage() {
  const { t } = useT("workbench");
  const qc = useQueryClient();
  const api = window.desktopAPI.forkWorkbench.settings;
  const { data: sites } = useQuery({ queryKey: SITES_KEY, queryFn: () => api.browserSites(), staleTime: 0 });
  return (
    <SettingsTab title={t(($) => $.tab.browser)} scope="device">
      <SettingsSection>
        <SettingsCard>
          <ChoiceRow
            setting="links"
            anchor="links"
            label={t(($) => $.settings.links)}
            description={t(($) => $.settings.links_hint)}
            options={[
              { value: "app", label: "Multica" },
              { value: "system", label: t(($) => $.settings.default_browser) },
            ]}
          />
          <SwitchRow
            setting="agentBrowser"
            anchor="browser-agents"
            label={t(($) => $.settings.agent_browser)}
            description={t(($) => $.settings.agent_browser_hint)}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        title={t(($) => $.settings.sign_ins)}
        description={t(($) => $.settings.sign_ins_hint)}
      >
        <SettingsCard>
          <SettingsRow
            anchor="sites"
            label={sites ? t(($) => $.settings.sites_n, { count: sites.length }) : t(($) => $.settings.sites)}
            description={sites ? describeSites(t, sites) : t(($) => $.common.checking)}
          >
            <ConfirmButton
              label={t(($) => $.common.clear)}
              name={t(($) => $.settings.clear_browser)}
              title={t(($) => $.settings.clear_browser_ask)}
              description={t(($) => $.settings.clear_browser_hint)}
              disabled={!sites?.length}
              onConfirm={async () => {
                await api.clearBrowser();
                await qc.invalidateQueries({ queryKey: SITES_KEY });
              }}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}
