"use client";

import type { ReactNode } from "react";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { useIssuePeekClick } from "../../../issues/surface/peek-context";
import { AppLink } from "../../../navigation";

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
