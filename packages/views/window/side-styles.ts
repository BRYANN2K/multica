export const SIDE_FOCUS =
  "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

/** A share of the text colour, so the chosen one stands out as much on a light background as on a dark one. */
export const SIDE_CHOSEN = "bg-foreground/10 text-foreground";

export const SIDE_ICON_BUTTON = `relative flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground aria-[current=page]:bg-foreground/10 aria-[current=page]:text-foreground data-popup-open:bg-foreground/10 ${SIDE_FOCUS}`;
