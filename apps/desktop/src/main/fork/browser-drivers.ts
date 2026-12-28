// Which agent uses which page, and whether a person has taken it back.

import type { ForkDriver } from "../../shared/fork-workbench";

/** One run of an agent. Two runs of the same agent each have their own page. */
export interface PageCaller {
  agent: string;
  run: string;
}

interface PageUse {
  driver: ForkDriver | null;
  run: string;
  /** Opened by an agent, so nobody misses it once it is done. */
  temporary: boolean;
  usedAt: number;
}

/** An agent this long without touching the page has moved on. */
const DRIVER_IDLE_MS = 10 * 60_000;
/** Pages agents forgot to close. */
const PAGE_IDLE_MS = 30 * 60_000;

export class PageDrivers {
  private readonly uses = new Map<string, PageUse>();

  constructor(private readonly onDriver: (tabId: string, driver: ForkDriver | null) => void) {}

  private set(tabId: string, use: PageUse, driver: ForkDriver | null): void {
    const { driver: before } = use;
    use.driver = driver;
    if (before?.name !== driver?.name || before?.held !== driver?.held) this.onDriver(tabId, driver);
  }

  opened(tabId: string, { agent, run }: PageCaller): void {
    if (!agent) return;
    const use = { driver: null, run, temporary: true, usedAt: Date.now() };
    this.uses.set(tabId, use);
    this.set(tabId, use, { name: agent, held: false });
  }

  /** False when a person has the page: the agent must wait. */
  use(tabId: string, { agent, run }: PageCaller): boolean {
    if (!agent) return true;
    const use = this.uses.get(tabId) ?? { driver: null, run, temporary: false, usedAt: 0 };
    this.uses.set(tabId, use);
    use.usedAt = Date.now();
    if (use.driver?.held) return false;
    use.run = run;
    this.set(tabId, use, { name: agent, held: false });
    return true;
  }

  driverOf(tabId: string): ForkDriver | null {
    return this.uses.get(tabId)?.driver ?? null;
  }

  /** The run using a page right now, unless a person has it. */
  callerOf(tabId: string): PageCaller | null {
    const use = this.uses.get(tabId);
    return use?.driver && !use.driver.held ? { agent: use.driver.name, run: use.run } : null;
  }

  isHeld(tabId: string): boolean {
    return this.uses.get(tabId)?.driver?.held ?? false;
  }

  hold(tabId: string, held: boolean): void {
    const use = this.uses.get(tabId);
    if (!use?.driver) return;
    use.usedAt = Date.now();
    // Someone who took a page may want to keep it: never close it behind them.
    if (held) use.temporary = false;
    this.set(tabId, use, { ...use.driver, held });
  }

  release(tabId: string): void {
    const use = this.uses.get(tabId);
    if (use) this.set(tabId, use, null);
  }

  /** An agent may close what an agent opened, not a person's page. */
  mayClose(tabId: string): boolean {
    return this.uses.get(tabId)?.temporary ?? false;
  }

  forget(tabId: string): void {
    this.uses.delete(tabId);
  }

  /** The page this run used last. */
  pageOf(run: string): string | null {
    let last: [string, PageUse] | null = null;
    for (const entry of this.uses) {
      if (entry[1].run === run && (!last || entry[1].usedAt >= last[1].usedAt)) last = entry;
    }
    return last?.[0] ?? null;
  }

  /** Let go of pages agents stopped using; returns those to close. */
  sweep(inFront: string | null): string[] {
    const close: string[] = [];
    for (const [tabId, use] of this.uses) {
      const idle = Date.now() - use.usedAt;
      if (idle > DRIVER_IDLE_MS) this.set(tabId, use, null);
      if (idle > PAGE_IDLE_MS && use.temporary && tabId !== inFront) close.push(tabId);
    }
    return close;
  }
}
