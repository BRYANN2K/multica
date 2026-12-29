"use client";

import { useState } from "react";
import { Input } from "@multica/ui/components/ui/input";
import { Switch } from "@multica/ui/components/ui/switch";
import type { VerdictTableWords } from "@multica/core/issues/criteria";
import type { ProofTableWords } from "@multica/core/issues/proofs";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { useT } from "../../../i18n";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "../../../settings/components/settings-layout";

/** Keeps what is typed until the field is left, then saves it or goes back. */
export function Field({ label, value, onSave, ...input }: { label: string; value: string; onSave: (text: string) => void; type?: string; min?: number; max?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      {...input}
      aria-label={label}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft.trim() !== value) onSave(draft.trim());
        setDraft(null);
      }}
    />
  );
}

const WORDS = ["criterion", "verdict", "held", "notHeld", "notProven"] as const satisfies readonly (keyof VerdictTableWords)[];

const PROOF_WORDS = ["proof", "redo", "commit"] as const satisfies readonly (keyof ProofTableWords)[];

/** The settings page of the plan. */
export function PlanSettingsPage() {
  const { t } = useT("plan");
  const settings = usePlanStore((s) => s.settings);
  const change = usePlanStore((s) => s.changeSettings);
  const number = (key: "nobodyAfterMinutes" | "lowDiskPercent" | "firstRows" | "nightFrom" | "nightTo" | "modelChecks" | "promiseMinutes", min: number, max: number) => ({
    type: "number",
    min,
    max,
    value: String(settings[key]),
    onSave: (text: string) => {
      const next = Number(text);
      if (text === "" || !Number.isFinite(next)) return;
      change({ [key]: Math.min(max, Math.max(min, Math.round(next))) });
    },
  });
  return (
    <SettingsTab title={t(($) => $.title)} description={t(($) => $.settings.description)} scope="device">
      <SettingsSection>
        <SettingsCard>
          <SettingsRow size="code" anchor="nobody" label={t(($) => $.settings.nobody)} description={t(($) => $.settings.nobody_hint)}>
            <Field label={t(($) => $.settings.nobody)} {...number("nobodyAfterMinutes", 1, 24 * 60)} />
          </SettingsRow>
          <SettingsRow anchor="auto-restart" label={t(($) => $.settings.auto_restart)} description={t(($) => $.settings.auto_restart_hint)}>
            <Switch aria-label={t(($) => $.settings.auto_restart)} checked={settings.autoRestart} onCheckedChange={(autoRestart) => change({ autoRestart })} />
          </SettingsRow>
          <SettingsRow size="code" anchor="disk" label={t(($) => $.settings.disk)} description={t(($) => $.settings.disk_hint)}>
            <Field label={t(($) => $.settings.disk)} {...number("lowDiskPercent", 0, 100)} />
          </SettingsRow>
          <SettingsRow size="code" anchor="rows" label={t(($) => $.settings.rows)} description={t(($) => $.settings.rows_hint)}>
            <Field label={t(($) => $.settings.rows)} {...number("firstRows", 1, 100)} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t(($) => $.score.title)}>
        <SettingsCard>
          <SettingsRow size="code" anchor="night" label={t(($) => $.settings.night_from)} description={t(($) => $.settings.night_hint)}>
            <Field label={t(($) => $.settings.night_from)} {...number("nightFrom", 0, 23)} />
          </SettingsRow>
          <SettingsRow size="code" label={t(($) => $.settings.night_to)}>
            <Field label={t(($) => $.settings.night_to)} {...number("nightTo", 0, 23)} />
          </SettingsRow>
          <SettingsRow size="code" anchor="model-checks" label={t(($) => $.settings.model_checks)} description={t(($) => $.settings.model_checks_hint)}>
            <Field label={t(($) => $.settings.model_checks)} {...number("modelChecks", 1, 1000)} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t(($) => $.promise.title)}>
        <SettingsCard>
          <SettingsRow size="code" anchor="promises" label={t(($) => $.settings.promise_minutes)} description={t(($) => $.settings.promise_minutes_hint)}>
            <Field label={t(($) => $.settings.promise_minutes)} {...number("promiseMinutes", 0, 24 * 60)} />
          </SettingsRow>
          <SettingsRow size="text" label={t(($) => $.settings.replace_words)} description={t(($) => $.settings.replace_words_hint)}>
            <Field
              label={t(($) => $.settings.replace_words)}
              value={settings.replaceWords}
              onSave={(text) => change({ replaceWords: text || DEFAULT_PLAN_SETTINGS.replaceWords })}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection anchor="words" title={t(($) => $.settings.words)} description={t(($) => $.settings.words_hint)}>
        <SettingsCard>
          {WORDS.map((key) => {
            const label = t(($) => $.settings[key]);
            return (
              <SettingsRow key={key} size="text" label={label}>
                <Field
                  label={label}
                  value={settings.verdictTable[key]}
                  // Emptied, a field takes its usual words again.
                  onSave={(text) => {
                    change({ verdictTable: { ...settings.verdictTable, [key]: text || DEFAULT_PLAN_SETTINGS.verdictTable[key] } });
                  }}
                />
              </SettingsRow>
            );
          })}
          {PROOF_WORDS.map((key) => {
            const label = t(($) => $.settings[key]);
            return (
              <SettingsRow key={key} size="text" label={label}>
                <Field
                  label={label}
                  value={settings.proofTable[key]}
                  onSave={(text) => change({ proofTable: { ...settings.proofTable, [key]: text || DEFAULT_PLAN_SETTINGS.proofTable[key] } })}
                />
              </SettingsRow>
            );
          })}
          <SettingsRow size="text" label={t(($) => $.settings.choices)} description={t(($) => $.settings.choices_hint)}>
            <Field
              label={t(($) => $.settings.choices)}
              value={settings.choiceWords}
              onSave={(text) => change({ choiceWords: text || DEFAULT_PLAN_SETTINGS.choiceWords })}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}
