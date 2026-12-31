import { providerDisplayName } from "@multica/core/runtimes";
import { SettingsCard, SettingsRow, SettingsSection } from "@multica/views/settings";
import { useT } from "@multica/views/i18n";

type Why = "gone" | "too_old" | "no_start";

/** What a reason of the daemon comes down to. Its own words are kept beside. */
export function whySkipped(reason: string): Why {
  if (reason.includes("no longer exists")) return "gone";
  if (reason.includes("below minimum") || reason.includes("below the minimum")) return "too_old";
  return "no_start";
}

/**
 * The tools this computer has and that no agent can use, with the reason. A
 * tool that broke would otherwise just be missing from the lists.
 */
export function SkippedTools({ tools }: { tools: Record<string, string> | undefined }) {
  const { t } = useT("settings");
  const rows = Object.entries(tools ?? {})
    .map(([provider, reason]) => ({ provider, reason, name: providerDisplayName(provider) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (rows.length === 0) return null;
  return (
    <SettingsSection title={t(($) => $.sections.skipped_tools.title)} description={t(($) => $.sections.skipped_tools.hint)}>
      <SettingsCard>
        {rows.map(({ provider, reason, name }) => (
          <SettingsRow
            key={provider}
            label={name}
            description={
              <span className="flex flex-col gap-0.5">
                <span>{t(($) => $.sections.skipped_tools[whySkipped(reason)])}</span>
                <span className="line-clamp-2 font-mono text-micro text-faint-foreground [overflow-wrap:anywhere]" title={reason}>
                  {reason}
                </span>
              </span>
            }
          >
            {null}
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
