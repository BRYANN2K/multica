"use client";

import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectListOptions, projectResourcesOptions } from "@multica/core/projects";
import { reposIn } from "@multica/core/projects/branches";
import { useState } from "react";
import { Input } from "@multica/ui/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { Switch } from "@multica/ui/components/ui/switch";
import type { VerdictTableWords } from "@multica/core/issues/criteria";
import type { ProofTableWords } from "@multica/core/issues/proofs";
import { CAUSES } from "@multica/core/projects/returns";
import { DEFAULT_PLAN_SETTINGS, projectPipelines, usePlanStore } from "@multica/core/projects/plan-store";
import { useT } from "../../../i18n";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "../../../settings/components/settings-layout";

/** Keeps what is typed until the field is left, then saves it or goes back. */
export function Field({ label, value, onSave, ...input }: { label: string; value: string; onSave: (text: string) => void; type?: string; min?: number; max?: number; disabled?: boolean; placeholder?: string }) {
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

function PipelineSettings() {
  const { t } = useT("plan");
  const wsId = useWorkspaceId();
  const { data: projects = [] } = useQuery({ ...projectListOptions(wsId), enabled: !!wsId });
  const [selected, select] = useState("");
  const current = projects.find((project) => project.id === selected) ?? projects[0];
  const projectId = current?.id ?? "";
  const { data: resources } = useQuery({ ...projectResourcesOptions(wsId, projectId), enabled: !!wsId && !!projectId });
  const pipelines = usePlanStore((state) => projectPipelines(state, wsId, projectId));
  const setPipeline = usePlanStore((state) => state.setPipeline);
  // A legacy, device-wide preference is only a hint until entered for a repository.
  const legacy = usePlanStore((state) => state.settings.releaseBranches);
  if (!projectId) return null;
  return (
    <>
      <SettingsRow size="select" anchor="branches" label={t(($) => $.settings.release_branches)} description={t(($) => $.settings.release_branches_hint)}>
        <Select
          items={projects.map((project) => ({ value: project.id, label: project.title }))}
          value={projectId}
          onValueChange={(id) => select(id ?? "")}
        >
          <SelectTrigger size="sm" className="w-full" aria-label={t(($) => $.promise.project)}>
            <SelectValue>{current?.title}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {projects.map((project) => <SelectItem key={project.id} value={project.id}>{project.title}</SelectItem>)}
          </SelectContent>
        </Select>
      </SettingsRow>
      {reposIn(resources ?? []).map((repo) => (
        <SettingsRow key={JSON.stringify([wsId, projectId, repo])} size="text" label={repo}>
          <Field label={repo} value={pipelines?.[repo.toLowerCase()] ?? ""} placeholder={legacy}
            onSave={(text) => setPipeline(wsId, projectId, repo, text)} />
        </SettingsRow>
      ))}
    </>
  );
}

/** The settings page of the plan. */
export function PlanSettingsPage() {
  const { t } = useT("plan");
  const settings = usePlanStore((s) => s.settings);
  const change = usePlanStore((s) => s.changeSettings);
  const number = (key: "nobodyAfterMinutes" | "lowDiskPercent" | "firstRows" | "nightFrom" | "nightTo" | "modelChecks" | "promiseMinutes" | "returnsBeforeRule" | "effectCards" | "maxRules" | "branchMinutes", min: number, max: number) => ({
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
    <SettingsTab title={t(($) => $.settings.name)} description={t(($) => $.settings.description)} scope="device">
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
          <PipelineSettings />
          <SettingsRow size="code" label={t(($) => $.settings.branch_minutes)} description={t(($) => $.settings.branch_minutes_hint)}>
            <Field label={t(($) => $.settings.branch_minutes)} {...number("branchMinutes", 1, 24 * 60)} />
          </SettingsRow>
          <SettingsRow size="code" anchor="decision" label={t(($) => $.settings.decision_label)} description={t(($) => $.settings.decision_label_hint)}>
            <Field
              label={t(($) => $.settings.decision_label)}
              value={settings.decisionLabel}
              onSave={(text) => change({ decisionLabel: text || DEFAULT_PLAN_SETTINGS.decisionLabel })}
            />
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
      <SettingsSection title={t(($) => $.returns.title)}>
        <SettingsCard>
          <SettingsRow size="code" anchor="returns" label={t(($) => $.settings.returns_before)} description={t(($) => $.settings.returns_before_hint)}>
            <Field label={t(($) => $.settings.returns_before)} {...number("returnsBeforeRule", 2, 100)} />
          </SettingsRow>
          <SettingsRow size="code" label={t(($) => $.settings.effect_cards)} description={t(($) => $.settings.effect_cards_hint)}>
            <Field label={t(($) => $.settings.effect_cards)} {...number("effectCards", 1, 1000)} />
          </SettingsRow>
          <SettingsRow size="code" label={t(($) => $.settings.max_rules)} description={t(($) => $.settings.max_rules_hint)}>
            <Field label={t(($) => $.settings.max_rules)} {...number("maxRules", 1, 1000)} />
          </SettingsRow>
          <SettingsRow size="text" label={t(($) => $.settings.rule_section)}>
            <Field
              label={t(($) => $.settings.rule_section)}
              value={settings.ruleSection}
              onSave={(text) => change({ ruleSection: text || DEFAULT_PLAN_SETTINGS.ruleSection })}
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
          {(["cause", "rule"] as const).map((key) => {
            const label = t(($) => $.settings[`${key}_column`]);
            return (
              <SettingsRow key={key} size="text" label={label}>
                <Field
                  label={label}
                  value={settings.returnWords[key]}
                  onSave={(text) => change({ returnWords: { ...settings.returnWords, [key]: text || DEFAULT_PLAN_SETTINGS.returnWords[key] } })}
                />
              </SettingsRow>
            );
          })}
          {CAUSES.map((cause) => {
            const label = t(($) => $.returns.cause[cause]);
            const { causes } = settings.returnWords;
            return (
              <SettingsRow key={cause} size="text" label={label}>
                <Field
                  label={label}
                  value={causes[cause]}
                  onSave={(text) => change({ returnWords: { ...settings.returnWords, causes: { ...causes, [cause]: text || DEFAULT_PLAN_SETTINGS.returnWords.causes[cause] } } })}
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
