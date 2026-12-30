"use client";

import type { ReactNode } from "react";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { useIssuePeekClick } from "../../../issues/surface/peek-context";
import { AppLink } from "../../../navigation";

/** Everything in a `relative` row opens its card: the link covers it. */
export const ROW_LINK = "after:absolute after:inset-0 after:content-['']";
/** What stands above that link: its own buttons and links keep their click. */
export const OVER_ROW_LINK = "pointer-events-none relative z-1 [&_:is(a,button)]:pointer-events-auto";
export const LINKED_ROW = "relative transition-colors hover:bg-accent/30 motion-reduce:transition-none";

/** Opens a card beside the page, or its own page with a modified click. */
export function CardLink({
  card,
  className,
  children,
}: {
  card: Pick<Issue, "id" | "identifier">;
  className?: string;
  children: ReactNode;
}) {
  const paths = useWorkspacePaths();
  const peek = useIssuePeekClick();
  return (
    <AppLink
      href={paths.issueDetail(issueRouteRef(card))}
      newTabTitle={card.identifier}
      onClick={(event) => void peek(card, event)}
      className={cn("rounded-sm outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring", className)}
    >
      {children}
    </AppLink>
  );
}
