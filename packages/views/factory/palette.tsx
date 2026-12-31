"use client";

/** Who and what can be put on a step: drag it there, or choose a step and press it. */

import { useState } from "react";
import type { Agent, MemberWithUser, Squad, WorkflowLane, WorkflowZone } from "@multica/core/types";
import { Input } from "@multica/ui/components/ui/input";
import { UserRound } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { useT } from "../i18n";
import { DRAG_GIFT } from "./factory-map";
import { encodeGift, type Gift } from "./gifts";

const CHIP =
  "flex h-7 max-w-44 shrink-0 cursor-grab items-center gap-1.5 rounded-full border border-surface-border bg-card px-2 text-caption transition-colors hover:bg-accent active:cursor-grabbing disabled:opacity-50";

export function Palette({
  agents,
  squads,
  members,
  lanes,
  zones,
  onApply,
  hint,
}: {
  agents: readonly Agent[];
  squads: readonly Squad[];
  members: readonly MemberWithUser[];
  lanes: readonly WorkflowLane[];
  zones: readonly WorkflowZone[];
  /** Applies to the chosen step; absent while none is chosen. */
  onApply?: (gift: Gift) => void;
  hint: string;
}) {
  const { t } = useT("factory");
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLocaleLowerCase();
  const match = (name: string) => !wanted || name.toLocaleLowerCase().includes(wanted);
  const actors = [
    ...agents.filter((a) => !a.archived_at).map((a) => ({ kind: "agent" as const, id: a.id, name: a.name })),
    ...squads.filter((s) => !s.archived_at).map((s) => ({ kind: "squad" as const, id: s.id, name: s.name })),
    ...members.map((m) => ({ kind: "member" as const, id: m.user_id, name: m.name })),
  ];
  const chip = (gift: Gift, label: string, icon?: React.ReactNode, key?: string) => (
    <button
      key={key ?? label}
      type="button"
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_GIFT, encodeGift(gift));
        event.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => onApply?.(gift)}
      aria-disabled={!onApply}
      title={label}
      className={cn(CHIP, !onApply && "text-muted-foreground")}
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  );

  return (
    <div role="toolbar" aria-label={t(($) => $.edit.palette)} className="flex min-w-0 shrink-0 items-center gap-3 border-b border-surface-border px-5 py-2">
      <span className="shrink-0 text-caption text-muted-foreground" title={hint}>{t(($) => $.edit.palette)}</span>
      {actors.length > 8 && (
        <Input value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t(($) => $.editor.choose)} placeholder={t(($) => $.editor.choose)} className="h-7 w-32 shrink-0" />
      )}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
        {chip({ kind: "nobody" }, t(($) => $.edit.palette_nobody), <UserRound aria-hidden className="size-3.5 shrink-0" />, "nobody")}
        {actors.filter((a) => match(a.name)).slice(0, 60).map((a) =>
          chip({ kind: a.kind, id: a.id }, a.name, <ActorAvatar actorType={a.kind} actorId={a.id} size="xs" profileLink={false} />, `${a.kind}:${a.id}`),
        )}
        {lanes.map((lane) => chip({ kind: "lane", id: lane.key }, `${t(($) => $.edit.palette_lane)} : ${lane.name}`, undefined, `lane:${lane.key}`))}
        {zones.map((zone) => chip({ kind: "zone", id: zone.key }, `${t(($) => $.edit.palette_zone)} : ${zone.name}`, undefined, `zone:${zone.key}`))}
      </div>
    </div>
  );
}
