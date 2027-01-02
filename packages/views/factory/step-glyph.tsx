"use client";

import { paletteColor } from "@multica/core/appearance";
import { STATUS_CONFIG } from "@multica/core/issues/config";
import { isBuiltInIssueStatus } from "@multica/core/issue-statuses";
import { cn } from "@multica/ui/lib/utils";
import { StatusIcon } from "../issues/components/status-icon";
import type { StatusInfo } from "./model";
import { stepIcon } from "./step-icons";

export const BUILT_IN: Record<string, string> = {
  backlog: "text-status-backlog",
  todo: "text-status-todo",
  in_progress: "text-status-in-progress",
  in_review: "text-status-in-review",
  blocked: "text-status-blocked",
  done: "text-status-done",
  cancelled: "text-status-cancelled",
};

/** The round icon of a step, tinted with its status color. */
export function StepGlyph({ statusKey, status, size = "md", tint }: { statusKey: string; status: StatusInfo; size?: "sm" | "md"; /** Stands in for the color of a status the app brings itself. */ tint?: string }) {
  const builtIn = isBuiltInIssueStatus(statusKey);
  const color = builtIn ? tint : status.color ? paletteColor(status.color) : undefined;
  const Named = stepIcon(status.icon);
  const inner = size === "sm" ? "size-3" : "size-3.5";
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border border-current/45 bg-current/10",
        size === "sm" ? "size-6" : "size-7",
        !color && (builtIn ? BUILT_IN[statusKey] : (STATUS_CONFIG[status.category]?.iconColor ?? "text-muted-foreground")),
      )}
      style={color ? { color } : undefined}
    >
      {Named ? (
        <Named className={inner} />
      ) : (
        <StatusIcon status={statusKey} category={status.category} icon={status.icon} inheritColor className={inner} />
      )}
    </span>
  );
}
