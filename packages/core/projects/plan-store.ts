"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";
import { DEFAULT_CHOICE_WORDS, FORMER_CHOICE_WORDS } from "../issues/choices";
import { DEFAULT_VERDICT_TABLE, type VerdictTableWords } from "../issues/criteria";
import { DEFAULT_PROOF_TABLE, type ProofTableWords } from "../issues/proofs";
import { validateGitRef } from "../github/repo-ref";
import { branchNames, type ReadBranches } from "./branches";
import type { NobodyNotices } from "./owner";
import { DEFAULT_RETURN_WORDS, type ReturnWords } from "./returns";

/** What a person chooses about the plan, on this computer. */
export interface PlanSettings {
  /** Minutes a card may stay with nobody before it is reported. */
  nobodyAfterMinutes: number;
  /** Restart a run that crashed by itself, once. Off unless the person turns it on. */
  autoRestart: boolean;
  /** Free space, in percent, under which a disk is reported. 0 never reports it. */
  lowDiskPercent: number;
  /** Rows a group of the plan shows before "Show more". */
  firstRows: number;
  /** Hours of the night, not counted as time a card was left alone. The same twice is no night. */
  nightFrom: number;
  nightTo: number;
  /** First checks a model needs before it is compared with another. */
  modelChecks: number;
  /** Weeks the results go back. */
  resultWeeks: number;
  /** The words of the tables in which agents say which criteria hold. */
  verdictTable: VerdictTableWords;
  /** The words of the tables in which agents show that they hold. */
  proofTable: ProofTableWords;
  /** Titles of the section where an agent says what it decided alone, separated by commas. */
  choiceWords: string;
  /** Legacy suggestion only. Never activates a pipeline. */
  releaseBranches: string;
  /** Minutes between two looks at them, while the plan is on screen. */
  branchMinutes: number;
  /** Label of the cards that wait for a decision. */
  decisionLabel: string;
  /** Minutes between two looks at the branches promises were merged into. 0 never tries their commands. */
  promiseMinutes: number;
  /** The words a criterion uses before the promise it takes the place of, separated by commas. */
  replaceWords: string;
  /** The words with which agents say why they refused. */
  returnWords: ReturnWords;
  /** Returns with the same cause before a rule is proposed. */
  returnsBeforeRule: number;
  /** Checked cards on each side of a rule, to say whether it works. */
  effectCards: number;
  /** Rules a skill may hold. */
  maxRules: number;
  /** Title of the section of a skill that holds them. */
  ruleSection: string;
}

export const DEFAULT_PLAN_SETTINGS: PlanSettings = {
  nobodyAfterMinutes: 10,
  autoRestart: false,
  lowDiskPercent: 10,
  firstRows: 5,
  nightFrom: 0,
  nightTo: 8,
  modelChecks: 20,
  resultWeeks: 4,
  verdictTable: DEFAULT_VERDICT_TABLE,
  proofTable: DEFAULT_PROOF_TABLE,
  choiceWords: DEFAULT_CHOICE_WORDS,
  releaseBranches: "",
  branchMinutes: 5,
  decisionLabel: "decision",
  promiseMinutes: 15,
  replaceWords: "Remplace, Replaces",
  returnWords: DEFAULT_RETURN_WORDS,
  returnsBeforeRule: 3,
  effectCards: 20,
  maxRules: 40,
  ruleSection: "Rules learned from returns",
};

/** More than the app keeps. */
const MAX_HIDDEN_TRAINS = 50;

type Pipelines = Readonly<Record<string, string>>;
const projectKey = (wsId: string, projectId: string) => JSON.stringify([wsId, projectId]);

export function projectPipelines(state: Pick<PlanState, "pipelines">, wsId: string, projectId: string) {
  return state.pipelines[projectKey(wsId, projectId)];
}

export function releasePipelines(pipelines: Pipelines | undefined, repos: string[]) {
  return repos.flatMap((repo) => {
    const names = branchNames(pipelines?.[repo.toLowerCase()] ?? "");
    if (names.length < 2 || names.some((name) => name === "HEAD" || name.startsWith("-") || !validateGitRef(name).ok)) return [];
    return [{ repo, names }];
  });
}

export function releaseOptions(wsId: string, projectId: string, repo: string, names: string[], read: ReadBranches, minutes: number) {
  return {
    queryKey: ["plan", "branches", wsId, projectId, repo, names],
    queryFn: () => read(repo, names),
    staleTime: minutes * 60_000,
    refetchInterval: minutes * 60_000,
    networkMode: "always" as const,
  };
}

interface PlanState {
  pipelines: Readonly<Record<string, Pipelines>>;
  setPipeline: (wsId: string, projectId: string, repo: string, text: string) => void;
  settings: PlanSettings;
  changeSettings: (patch: Partial<PlanSettings>) => void;
  /** Cards already reported as having nobody, by workspace. */
  notices: Readonly<Record<string, NobodyNotices>>;
  setNotices: (wsId: string, notices: NobodyNotices) => void;
  /** Cards already restarted, with the step they were at. */
  restarted: Readonly<Record<string, string>>;
  setRestarted: (issueId: string, status: string) => void;
  /** Merge trains that ended and were put away. */
  hiddenTrains: readonly string[];
  hideTrain: (id: string) => void;
  /** Labels the app made, by workspace: one a person deleted does not come back. */
  madeLabels: Readonly<Record<string, string>>;
  setMadeLabel: (wsId: string, name: string) => void;
  /** The document that holds the promises of a project. */
  registers: Readonly<Record<string, string>>;
  setRegister: (projectId: string, docId: string) => void;
  /** Done cards already read for their promises, with the change they were read at. */
  keptCards: Readonly<Record<string, string>>;
  setKeptCards: (cards: Readonly<Record<string, string>>) => void;
}

export const usePlanStore = create<PlanState>()(
  persist(
    (set) => ({
      pipelines: {},
      setPipeline: (wsId, projectId, repo, text) => set((state) => {
        const key = projectKey(wsId, projectId);
        const next = { ...state.pipelines[key] };
        if (text.trim()) next[repo.toLowerCase()] = text.trim();
        else delete next[repo.toLowerCase()];
        const pipelines = { ...state.pipelines };
        if (Object.keys(next).length) pipelines[key] = next;
        else delete pipelines[key];
        return { pipelines };
      }),
      settings: DEFAULT_PLAN_SETTINGS,
      changeSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      notices: {},
      setNotices: (wsId, notices) => set((s) => ({ notices: { ...s.notices, [wsId]: notices } })),
      restarted: {},
      setRestarted: (issueId, status) => set((s) => ({ restarted: { ...s.restarted, [issueId]: status } })),
      hiddenTrains: [],
      hideTrain: (id) => set((s) => ({ hiddenTrains: [id, ...s.hiddenTrains].slice(0, MAX_HIDDEN_TRAINS) })),
      madeLabels: {},
      setMadeLabel: (wsId, name) => set((s) => ({ madeLabels: { ...s.madeLabels, [wsId]: name } })),
      registers: {},
      setRegister: (projectId, docId) => set((s) => ({ registers: { ...s.registers, [projectId]: docId } })),
      keptCards: {},
      setKeptCards: (cards) => set((s) => ({ keptCards: { ...s.keptCards, ...cards } })),
    }),
    {
      name: "multica_plan",
      storage: createJSONStorage(() => defaultStorage),
      // A setting added later takes its usual value.
      merge: (saved, now) => {
        const kept = (saved ?? {}) as Partial<PlanState>;
        const settings = { ...now.settings, ...kept.settings };
        if (settings.choiceWords === FORMER_CHOICE_WORDS) settings.choiceWords = DEFAULT_CHOICE_WORDS;
        return { ...now, ...kept, settings };
      },
    },
  ),
);
