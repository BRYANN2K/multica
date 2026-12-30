// What a person can choose about the workbench. Kept on this computer.

export const FORK_SETTINGS_GET = "fork-settings:get";
export const FORK_SETTINGS_SET = "fork-settings:set";
export const FORK_SETTINGS_EVENT = "fork-settings:changed";
export const FORK_BROWSER_SITES = "fork-settings:browser-sites";
export const FORK_BROWSER_CLEAR = "fork-settings:browser-clear";

export interface ForkSettings {
  /** Where a click on a web link goes. Shift-click always leaves for the default browser. */
  links: "app" | "system";
  agentBrowser: boolean;
  agentTerminals: boolean;
  /** 0 follows the person's Ghostty. */
  terminalFontSize: number;
  /** Seconds a running command survives its tab, so that closing can be undone. */
  terminalGraceSeconds: number;
  /** Show the app of a pull request as soon as it answers. */
  openRuns: boolean;
  /** Minutes without a page open on it. 0 never stops it. */
  runIdleMinutes: number;
  hideTestServers: boolean;
  /** Link the ticket a pull request's branch names. */
  linkBranchTickets: boolean;
  /** Offer the tickets an issue's text names. */
  suggestTickets: boolean;
  /**
   * Project the issues of a source are for, by `<workspace>/<source>`. Without
   * an entry the app finds it; `""` is no project, `hidden` leaves the source out.
   */
  ticketProjects: Record<string, string>;
  /** Minutes between two readings of the open issues. 0 reads them when asked. */
  ticketRefreshMinutes: number;
}

export const HIDDEN_SOURCE = "hidden";

export const DEFAULT_FORK_SETTINGS: ForkSettings = {
  links: "app",
  agentBrowser: true,
  agentTerminals: true,
  terminalFontSize: 0,
  terminalGraceSeconds: 30,
  openRuns: true,
  runIdleMinutes: 30,
  hideTestServers: true,
  linkBranchTickets: true,
  suggestTickets: true,
  ticketProjects: {},
  ticketRefreshMinutes: 5,
};

export const TERMINAL_FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20];
export const TERMINAL_GRACE_SECONDS = [0, 10, 30, 60, 300];
export const RUN_IDLE_MINUTES = [15, 30, 60, 240, 0];
export const TICKET_REFRESH_MINUTES = [1, 5, 15, 60, 0];

/** Only what is known and of the right kind: the file can be edited by hand. */
export function readForkSettings(value: unknown): ForkSettings {
  const given = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const settings: Record<string, unknown> = { ...DEFAULT_FORK_SETTINGS };
  for (const [key, usual] of Object.entries(DEFAULT_FORK_SETTINGS)) {
    if (typeof given[key] === typeof usual) settings[key] = given[key];
  }
  if (settings.links !== "system") settings.links = "app";
  if (!TERMINAL_FONT_SIZES.includes(settings.terminalFontSize as number)) settings.terminalFontSize = 0;
  if (!TERMINAL_GRACE_SECONDS.includes(settings.terminalGraceSeconds as number)) settings.terminalGraceSeconds = DEFAULT_FORK_SETTINGS.terminalGraceSeconds;
  if (!RUN_IDLE_MINUTES.includes(settings.runIdleMinutes as number)) settings.runIdleMinutes = DEFAULT_FORK_SETTINGS.runIdleMinutes;
  if (!TICKET_REFRESH_MINUTES.includes(settings.ticketRefreshMinutes as number)) settings.ticketRefreshMinutes = DEFAULT_FORK_SETTINGS.ticketRefreshMinutes;
  settings.ticketProjects = Object.fromEntries(
    Object.entries(settings.ticketProjects ?? {}).filter(([, project]) => typeof project === "string"),
  );
  return settings as unknown as ForkSettings;
}

export interface ForkSettingsApi {
  get: () => Promise<ForkSettings>;
  set: (patch: Partial<ForkSettings>) => Promise<ForkSettings>;
  onChange: (callback: (settings: ForkSettings) => void) => () => void;
  /** The sites the built-in browser keeps something of, such as a sign-in. */
  browserSites: () => Promise<string[]>;
  clearBrowser: () => Promise<void>;
}
