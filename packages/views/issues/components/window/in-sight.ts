const CARD_STALE_MS = 5 * 60_000;

/** A card in sight reads its own history; what another page read is shown as is. */
export const inSight = (onScreen: boolean) => ({
  enabled: onScreen,
  staleTime: CARD_STALE_MS,
  refetchOnWindowFocus: false,
});
