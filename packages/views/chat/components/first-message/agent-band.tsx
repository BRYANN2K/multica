"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { isAgentRuntimeBound } from "@multica/core/agents";
import { useWorkspacePresenceMap } from "@multica/core/agents/use-agent-presence";
import { useWorkspaceId } from "@multica/core/hooks";
import type { Agent } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { matchesPinyin } from "../../../editor/extensions/pinyin-match";
import { useT } from "../../../i18n";
import { AgentMark } from "./agent-mark";

/** From this many agents the band has a search field. */
export const SEARCH_FROM = 9;

/** An agent's role in a few words: the first line of its description. */
export const roleOf = (agent: Agent) => agent.description?.trim().split("\n")[0] ?? "";

/**
 * The agents the person can talk to, each with its light. Pointing or arrows
 * preview one behind the band, Enter or a click takes it.
 */
export function AgentBand({
  open,
  agents,
  currentId,
  lookedId,
  onLook,
  onChoose,
  onClose,
}: {
  open: boolean;
  agents: Agent[];
  currentId: string;
  lookedId: string;
  onLook: (agentId: string) => void;
  onChoose: (agent: Agent) => void;
  /** `escape` gives the focus back to what opened the band. */
  onClose: (reason: "escape" | "leave") => void;
}) {
  const { t } = useT("first");
  const { t: tChat } = useT("chat");
  const { byAgent } = useWorkspacePresenceMap(useWorkspaceId());
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const searchable = agents.length >= SEARCH_FROM;
  const needle = query.trim().toLowerCase();
  const seen = agents.filter((agent) => {
    const text = `${agent.name} ${roleOf(agent)}`.toLowerCase();
    return !needle || text.includes(needle) || matchesPinyin(agent.name, needle);
  });
  const active = seen.find((agent) => agent.id === lookedId) ?? seen[0];
  const optionId = (agent: Agent) => `${listId}-${agent.id}`;

  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setQuery("");
  }

  useEffect(() => {
    if (!open) return;
    (searchRef.current ?? listRef.current)?.focus({ preventScroll: true });
  }, [open]);

  const activeId = active ? optionId(active) : null;
  useEffect(() => {
    if (open && activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [open, activeId]);

  const choose = (agent: Agent) => {
    if (isAgentRuntimeBound(agent)) onChoose(agent);
  };

  const move = (to: number) => {
    const next = seen[Math.max(0, Math.min(seen.length - 1, to))];
    if (next) onLook(next.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const inSearch = event.target === searchRef.current;
    const at = active ? seen.indexOf(active) : 0;
    // In the search field the side arrows belong to the caret.
    const step =
      event.key === "ArrowDown" || (!inSearch && event.key === "ArrowRight")
        ? 1
        : event.key === "ArrowUp" || (!inSearch && event.key === "ArrowLeft")
          ? -1
          : 0;
    if (step) move(at + step);
    else if (!inSearch && event.key === "Home") move(0);
    else if (!inSearch && event.key === "End") move(seen.length - 1);
    else if (event.key === "Enter" && active) choose(active);
    else if (event.key === "Escape") onClose("escape");
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      data-slot="first-agent-band"
      inert={!open}
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        // Tabbing away closes; a click elsewhere is handled by the screen.
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onClose("leave");
      }}
      className={cn(
        "absolute inset-x-0 bottom-3 flex flex-col items-center gap-2 transition-[opacity,translate] duration-200 ease-ui-out starting:translate-y-2 starting:opacity-0 motion-reduce:transition-none",
        !open && "pointer-events-none translate-y-2 opacity-0 duration-150",
      )}
    >
      {searchable && (
        <input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          aria-label={t(($) => $.search, { total: agents.length })}
          aria-controls={listId}
          aria-activedescendant={activeId ?? undefined}
          placeholder={t(($) => $.search, { total: agents.length })}
          data-first-veil
          className="w-64 max-w-full rounded-lg border border-border bg-surface px-3 py-1 text-label text-foreground outline-none placeholder:text-muted-foreground focus:border-foreground/25 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
        />
      )}
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-orientation="horizontal"
        aria-label={t(($) => $.agents)}
        aria-activedescendant={activeId ?? undefined}
        tabIndex={0}
        className="group/band flex max-w-full gap-1 overflow-x-auto px-5 py-1 outline-none no-scrollbar"
      >
        {seen.map((agent) => {
          const bound = isAgentRuntimeBound(agent);
          const offline = byAgent.get(agent.id)?.availability === "offline";
          const note = !bound ? tChat(($) => $.window.agent_needs_runtime) : offline ? t(($) => $.offline) : null;
          const role = roleOf(agent);
          return (
            <div
              key={agent.id}
              id={optionId(agent)}
              role="option"
              aria-selected={agent.id === currentId}
              aria-disabled={!bound || undefined}
              data-active={agent === active || undefined}
              onPointerMove={() => agent !== active && onLook(agent.id)}
              onClick={() => choose(agent)}
              className={cn(
                "flex min-w-26 max-w-44 shrink-0 cursor-pointer flex-col items-center gap-0.5 rounded-xl border border-transparent px-3 pt-2 pb-2 text-muted-foreground transition-colors duration-150 motion-reduce:transition-none",
                "data-active:border-border data-active:bg-surface/80 data-active:text-foreground",
                "group-focus-visible/band:data-active:border-ring",
                !bound && "cursor-default opacity-60",
              )}
            >
              <span className={cn("flex size-12 items-center justify-center", agent !== active && "opacity-60")}>
                <AgentMark agent={agent} size={48} avatar="xl" />
              </span>
              <span className="max-w-full truncate text-label font-medium">{agent.name}</span>
              {role && <span className="max-w-full truncate text-micro">{role}</span>}
              {note && <span className="max-w-full truncate text-micro text-warning">{note}</span>}
            </div>
          );
        })}
        {seen.length === 0 && <p className="py-4 text-label text-muted-foreground">{t(($) => $.no_match)}</p>}
      </div>
    </div>
  );
}
