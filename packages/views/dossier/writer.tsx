"use client";

import { useActorName } from "@multica/core/workspace/hooks";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { useT } from "../i18n";

/** Who wrote something: a person or an agent; unknown for what was written before authors were kept. */
export function Writer({ type, id, className }: { type: string | null; id: string | null; className?: string }) {
  const { t } = useT("dossier");
  const { getActorName } = useActorName();
  const name = type && id ? getActorName(type, id) : null;
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      {name && <ActorAvatar actorType={type!} actorId={id!} size="xs" />}
      <span dir="auto" className="min-w-0 truncate">{name ?? t(($) => $.view.unknown_writer)}</span>
    </span>
  );
}
