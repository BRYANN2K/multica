"use client";

import type { IssueStatusCategory } from "@multica/core/types";
import { stepIcon } from "../../factory/step-icons";
import { StatusIcon } from "../../issues/components/status-icon";

/** A step's own icon, in the color around it. */
export function StepMark({
  statusKey,
  category,
  icon,
  className,
}: {
  statusKey: string;
  category: IssueStatusCategory;
  icon: string | null;
  className?: string;
}) {
  const Named = stepIcon(icon);
  return Named ? (
    <Named aria-hidden className={className} />
  ) : (
    <StatusIcon status={statusKey} category={category} icon={icon} inheritColor className={className} />
  );
}
