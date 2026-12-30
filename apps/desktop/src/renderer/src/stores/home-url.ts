// The home of the full window: the Chat page with nothing sent yet,
// `/{workspace}/chat?home=1`. Its first message turns the address into
// `?session=...`, and the tab into a discussion like any other.

export const homeUrl = (slug: string): string => `/${slug}/chat?home=1`;

export function isHomeUrl(url: string): boolean {
  const [, page, query] = /^\/[^/?#]+\/([^/?#]+)\/?(?:\?([^#]*))?/.exec(url) ?? [];
  if (page !== "chat") return false;
  const params = new URLSearchParams(query);
  return params.get("home") === "1" && !params.get("session");
}

// In the full window the home is not a tab a person sees, and closing the last
// tab leads to it. The classic layout shows it like any other tab. A flag and
// not a store: it is only read when something is done, never to render.
let leads = false;

export const setHomeLeads = (value: boolean): void => {
  leads = value;
};

export const homeLeads = (): boolean => leads;

/** The tabs a person can see in the strip. */
export const visibleTabs = <T extends { url: string }>(tabs: T[]): T[] =>
  leads ? tabs.filter((tab) => !isHomeUrl(tab.url)) : tabs;

/** Closing the tab in front of this group closes the window: nothing is left behind it. */
export function closesWindow(group: { tabs: { url: string }[]; projectId?: string | null } | undefined): boolean {
  if (!group) return true;
  const [only, ...rest] = group.tabs;
  if (rest.length > 0 || group.projectId) return false;
  return !leads || !only || isHomeUrl(only.url);
}
