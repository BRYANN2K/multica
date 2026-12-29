import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "@multica/views/settings";
import { useT } from "@multica/views/i18n";
import { TERMINAL_FONT_SIZES, TERMINAL_GRACE_SECONDS } from "@shared/fork-settings";
import { useDelayName } from "../shared/delay-name";
import { AddTarget, TERMINAL_TARGETS } from "../terminal/terminal-menu";
import { ConfirmButton } from "./confirm-button";
import { ChoiceRow, SwitchRow } from "./rows";

export default function TerminalsPage() {
  const { t } = useT("workbench");
  const delayName = useDelayName();
  const qc = useQueryClient();
  const api = window.desktopAPI.forkWorkbench;
  const { data: look } = useQuery({
    queryKey: ["fork", "terminal", "appearance"],
    queryFn: () => api.getTerminalAppearance(),
  });
  const { data: targets = [] } = useQuery({ queryKey: TERMINAL_TARGETS, queryFn: () => api.listTerminalTargets() });
  const saved = targets.filter(({ kind }) => kind === "custom");
  const refresh = () => qc.invalidateQueries({ queryKey: TERMINAL_TARGETS });
  const usual = look?.fontSize ?? 13;
  return (
    <SettingsTab title="Terminals" scope="device">
      <SettingsSection>
        <SettingsCard>
          <ChoiceRow
            setting="terminalFontSize"
            anchor="text-size"
            label="Text size"
            description={look ? "Font, colors and cursor come from your Ghostty settings." : "Colors follow the theme of the app."}
            options={[
              { value: 0, label: look?.fontSize ? `Ghostty (${usual})` : `Default (${usual})` },
              ...TERMINAL_FONT_SIZES.map((size) => ({ value: size, label: String(size) })),
            ]}
          />
          <ChoiceRow
            setting="terminalGraceSeconds"
            anchor="terminal-grace"
            label={t(($) => $.settings.terminal_grace)}
            description={t(($) => $.settings.terminal_grace_hint)}
            options={TERMINAL_GRACE_SECONDS.map((seconds) => ({
              value: seconds,
              label: seconds ? delayName(seconds) : t(($) => $.settings.stop_at_once),
            }))}
          />
          <SwitchRow
            setting="agentTerminals"
            anchor="terminal-agents"
            label="Let agents use terminals"
            description="You see what they type, and typing yourself takes the terminal back."
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        title="Saved commands"
        description="Listed when you open a terminal, with your SSH hosts and pods."
        anchor="commands"
      >
        <SettingsCard>
          {saved.map((target) => (
            <SettingsRow
              key={target.id}
              label={target.label}
              description={target.detail === target.label ? undefined : <code className="font-mono">{target.detail}</code>}
            >
              <ConfirmButton
                label="Remove"
                name={`Remove ${target.label}`}
                title={`Remove ${target.label}?`}
                description="Terminals already open on it stay open."
                onConfirm={async () => {
                  await api.removeTerminalTarget(target.id);
                  await refresh();
                }}
              />
            </SettingsRow>
          ))}
          <div className="p-2">
            <AddTarget submitLabel="Save" onAdded={async () => void (await refresh())} />
          </div>
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}
