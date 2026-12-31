/** What the measures view says about each step, from the live numbers. Pure. */

import type { FactoryLive } from "@multica/core/types";
import type { FactoryModel, FactoryStepModel } from "./model";

export interface StepMeasure {
  key: string;
  seconds: number | null;
  /** 0 to 1, against the slowest step. */
  share: number;
  passages: number;
  returns: number;
  waits: number;
  person: boolean;
}

export interface Measures {
  steps: Map<string, StepMeasure>;
  /** Usual times added up, and the part spent on steps a person handles. */
  total: number | null;
  waiting: number;
  longestWait: StepMeasure | null;
  mostReturns: StepMeasure | null;
}

const personStep = (step: FactoryStepModel) => ["member", "creator", "project_lead"].includes(step.step.handler.type);

export function measuresOf(model: Pick<FactoryModel, "path">, live: FactoryLive | null): Measures {
  const numbers = new Map((live?.steps ?? []).map((s) => [s.status_key, s]));
  const steps = model.path.map((step): StepMeasure => {
    const found = numbers.get(step.key);
    return {
      key: step.key,
      seconds: found && found.passages > 0 ? found.median_seconds : null,
      share: 0,
      passages: found?.passages ?? 0,
      returns: found?.returns ?? 0,
      waits: found?.by_state.waits ?? 0,
      person: personStep(step),
    };
  });
  const slowest = Math.max(0, ...steps.map((s) => s.seconds ?? 0));
  for (const step of steps) step.share = slowest > 0 ? (step.seconds ?? 0) / slowest : 0;
  const timed = steps.filter((s) => s.seconds !== null);
  const top = (list: StepMeasure[], of: (s: StepMeasure) => number) =>
    list.reduce<StepMeasure | null>((best, s) => (of(s) > 0 && (!best || of(s) > of(best)) ? s : best), null);
  return {
    steps: new Map(steps.map((s) => [s.key, s])),
    total: timed.length ? timed.reduce((sum, s) => sum + s.seconds!, 0) : null,
    waiting: timed.filter((s) => s.person).reduce((sum, s) => sum + s.seconds!, 0),
    // Under a second reads as "0 s", which is no wait to point at.
    longestWait: top(steps.filter((s) => s.person), (s) => Math.floor(s.seconds ?? 0)),
    mostReturns: top(steps, (s) => (s.passages ? s.returns / s.passages : 0)),
  };
}
