"use client";

import { PREWARM_IDLE_CHOICES, useAgentPrewarmStore } from "@multica/core/chat/prewarm";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@multica/ui/components/ui/select";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../../i18n";
import { SettingsRow } from "./settings-layout";

/** Start a discussion's agent while its message is being written. */
export function AgentPrewarmRows() {
  const { t } = useT("settings");
  const enabled = useAgentPrewarmStore((s) => s.enabled);
  const setEnabled = useAgentPrewarmStore((s) => s.setEnabled);
  const idleSeconds = useAgentPrewarmStore((s) => s.idleSeconds);
  const setIdleSeconds = useAgentPrewarmStore((s) => s.setIdleSeconds);
  const delay = (seconds: number) =>
    t(($) => $.preferences.prewarm_delay_minutes, { minutes: seconds / 60 });
  return (
    <>
      <SettingsRow
        label={t(($) => $.preferences.prewarm)}
        description={t(($) => $.preferences.prewarm_description)}
        anchor="agent-prewarm"
      >
        <Switch checked={enabled} onCheckedChange={setEnabled} aria-label={t(($) => $.preferences.prewarm)} />
      </SettingsRow>
      {enabled && (
        <SettingsRow label={t(($) => $.preferences.prewarm_delay)}>
          <Select
            items={PREWARM_IDLE_CHOICES.map((seconds) => ({ value: String(seconds), label: delay(seconds) }))}
            value={String(idleSeconds)}
            onValueChange={(value) => value && setIdleSeconds(Number(value))}
          >
            <SelectTrigger size="sm" className="w-full" aria-label={t(($) => $.preferences.prewarm_delay)}>
              <SelectValue>{delay(idleSeconds)}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {PREWARM_IDLE_CHOICES.map((seconds) => (
                <SelectItem key={seconds} value={String(seconds)}>
                  {delay(seconds)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      )}
    </>
  );
}
