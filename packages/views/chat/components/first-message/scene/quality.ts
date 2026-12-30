/** From the finest picture to the lightest: resolution first, then one point in two. */
export const QUALITY_LEVELS = [
  { ratio: 2, stride: 1 },
  { ratio: 1.5, stride: 1 },
  { ratio: 1.25, stride: 1 },
  { ratio: 1.25, stride: 2 },
  { ratio: 1, stride: 2 },
] as const;

/** Above this many milliseconds of work, a frame is too heavy. */
const WORK_BUDGET_MS = 12;
/** Without a GPU clock: frames this far apart are being missed on a 60 Hz screen. */
const INTERVAL_BUDGET_MS = 22;
const WINDOW = 45;
/** The first frames pay for compiling and uploading: they say nothing. */
const WARMUP = 20;

export interface FrameCost {
  /** Time between this frame and the one before. */
  interval: number;
  /** Time the main thread spent drawing it. */
  cpu: number;
  /** Time the GPU spent on a recent one, when it can say. */
  gpu: number | null;
}

/** Watches what frames cost and gives up quality, never taking it back, so the picture does not pulse. */
export function createGovernor(start = 0) {
  let level = start;
  let seen = -WARMUP;
  let cpu = 0;
  // The GPU's clock answers some frames only: averaged over those that have it.
  let gpu = 0;
  let timed = 0;
  let clocked = false;
  let interval = 0;
  return {
    get level() {
      return level;
    },
    /** True when the level just dropped. */
    sample(cost: FrameCost): boolean {
      seen++;
      if (seen <= 0) return false;
      cpu += cost.cpu;
      interval += cost.interval;
      if (cost.gpu !== null) {
        clocked = true;
        gpu += cost.gpu;
        timed++;
      }
      if (seen < WINDOW) return false;
      const heavy =
        cpu / seen > WORK_BUDGET_MS ||
        (timed > 0 && gpu / timed > WORK_BUDGET_MS) ||
        (!clocked && interval / seen > INTERVAL_BUDGET_MS);
      seen = cpu = gpu = timed = interval = 0;
      if (!heavy || level === QUALITY_LEVELS.length - 1) return false;
      level++;
      seen = -WARMUP;
      return true;
    },
  };
}
