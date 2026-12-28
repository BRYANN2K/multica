import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "@multica/views/settings";
import { ConfirmButton } from "./confirm-button";
import { ChoiceRow, SwitchRow } from "./rows";

const SITES_KEY = ["fork", "browser-sites"] as const;
const SHOWN = 4;

export function describeSites(sites: string[]): string {
  if (sites.length === 0) return "No site has saved anything.";
  const more = sites.length - SHOWN;
  return `${sites.slice(0, SHOWN).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

export default function BrowserPage() {
  const qc = useQueryClient();
  const api = window.desktopAPI.forkWorkbench.settings;
  const { data: sites } = useQuery({ queryKey: SITES_KEY, queryFn: () => api.browserSites(), staleTime: 0 });
  return (
    <SettingsTab title="Browser" scope="device">
      <SettingsSection>
        <SettingsCard>
          <ChoiceRow
            setting="links"
            anchor="links"
            label="Open links in"
            description="Shift-click always opens your default browser."
            options={[
              { value: "app", label: "Multica" },
              { value: "system", label: "Default browser" },
            ]}
          />
          <SwitchRow
            setting="agentBrowser"
            anchor="browser-agents"
            label="Let agents use the browser"
            description="They open pages in tabs of their own to check their work. You can take over at any time."
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        title="Saved sign-ins"
        description="Separate from your other browsers. Agents that use this browser are signed in to the same sites."
      >
        <SettingsCard>
          <SettingsRow
            anchor="sites"
            label={sites ? `${sites.length} ${sites.length === 1 ? "site" : "sites"}` : "Sites"}
            description={sites ? describeSites(sites) : "Checking"}
          >
            <ConfirmButton
              label="Clear"
              name="Clear browsing data"
              title="Clear browsing data?"
              description="You are signed out of every site in Multica's browser, and what they saved on this Mac is deleted. Your other browsers are not affected."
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
