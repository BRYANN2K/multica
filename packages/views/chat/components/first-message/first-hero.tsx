"use client";

import { Fragment, useEffect, useRef, type ReactNode } from "react";
import { ChevronDown } from "@multica/ui/icons";
import type { Agent, Project } from "@multica/core/types";
import { Tooltip, TooltipContent, TooltipTrigger } from "@multica/ui/components/ui/tooltip";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { useInStudio } from "../../../window/window-host";
import { ProjectPicker } from "../../../projects/components/project-picker";
import { AgentBand } from "./agent-band";
import { AgentMark } from "./agent-mark";
import type { FirstScreenOptions } from "./use-first-screen";

const LINK =
  "cursor-pointer rounded-lg outline-none transition-colors duration-150 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-60";

/** Fills a translated sentence's `{agent}` and `{project}` with controls, in the language's order. */
function weave(sentence: string, parts: Record<string, ReactNode>) {
  return sentence.split(/\{(agent|project)\}/).map((piece, index) => (
    <Fragment key={index}>{index % 2 ? parts[piece] : piece}</Fragment>
  ));
}

export interface FirstHeroProps {
  agent: Agent;
  options: FirstScreenOptions;
  projects: Project[];
  projectId: string | null;
  onProjectChange?: (projectId: string | null) => void;
  projectDisabled: boolean;
  picking: boolean;
  onPickingChange: (picking: boolean) => void;
  lookedId: string;
  onLook: (agentId: string) => void;
  /** The box is open at the bottom: the title leaves it the place. */
  docked: boolean;
  /** A long draft stands where the title was. */
  crowded: boolean;
  /** The message left: the title fades where it stood. */
  leavingHeight: number | null;
}

/** The title of an empty chat, who answers, and where the work belongs. */
export function FirstHero({
  agent,
  options,
  projects,
  projectId,
  onProjectChange,
  projectDisabled,
  picking,
  onPickingChange,
  lookedId,
  onLook,
  docked,
  crowded,
  leavingHeight,
}: FirstHeroProps) {
  const { t } = useT("first");
  const { t: tChat } = useT("chat");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const leaving = leavingHeight !== null;
  const project = projects.find((item) => item.id === projectId);
  // The Studio frame's home has lists under the box: the title sits on it.
  const studio = useInStudio();
  const description = agent.description?.trim();
  const choosable = options.agents.some((other) => other.id !== agent.id);

  const close = (reason: "escape" | "leave" | "outside") => {
    onPickingChange(false);
    if (reason === "leave") return;
    // Once the title is back: until then the trigger is inert and takes no focus.
    setTimeout(() => {
      const focused = document.activeElement;
      // A click outside keeps what it focused; a click on the ground gives it back.
      const lost = !focused || focused === document.body || rootRef.current?.contains(focused);
      if (reason === "escape" || lost) triggerRef.current?.focus();
    });
  };
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!picking) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-slot="first-agent-band"]') || triggerRef.current?.contains(target)) return;
      closeRef.current("outside");
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [picking]);

  const name = (
    <>
      <AgentMark agent={agent} size={24} avatar="sm" />
      <span className="truncate font-medium">{agent.name}</span>
    </>
  );
  const chip = "-mr-1 inline-flex max-w-56 items-center gap-1 px-1 align-middle text-foreground";
  const agentPart = choosable ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="listbox"
            aria-expanded={picking}
            aria-label={t(($) => $.change_agent, { name: agent.name })}
            className={cn(chip, LINK)}
            onClick={() => {
              onLook(agent.id);
              onPickingChange(!picking);
            }}
          />
        }
      >
        {name}
        <ChevronDown aria-hidden className="size-3 shrink-0 opacity-60" />
      </TooltipTrigger>
      {description && !picking && <TooltipContent className="max-w-72">{description}</TooltipContent>}
    </Tooltip>
  ) : (
    <span className={chip}>{name}</span>
  );

  const projectPart = onProjectChange ? (
    <ProjectPicker
      projectId={projectId}
      onUpdate={(updates) => onProjectChange(updates.project_id ?? null)}
      disabled={projectDisabled}
      align="center"
      trigger={project ? project.title : t(($) => $.choose_project)}
      triggerRender={
        <button
          type="button"
          disabled={projectDisabled}
          aria-label={project ? t(($) => $.change_project, { name: project.title }) : undefined}
          className={cn(
            LINK,
            "max-w-56 truncate px-1 text-foreground underline decoration-border underline-offset-4",
          )}
        />
      }
    />
  ) : null;

  const values = { agent: "{agent}", project: "{project}" };
  const sentence = !projectPart
    ? t(($) => $.with_agent, values)
    : project
      ? t(($) => $.with_agent_on_project, values)
      : t(($) => $.with_agent_or_project, values);

  return (
    <div
      ref={rootRef}
      data-first-overlay="hero"
      inert={leaving}
      style={leaving ? { height: leavingHeight } : undefined}
      className={cn(
        "z-10 flex min-h-0 flex-col justify-end px-6 pb-4 text-center",
        leaving
          ? "pointer-events-none absolute inset-x-0 top-0 -translate-y-2 opacity-0 transition-[opacity,translate] duration-150 ease-ui-in motion-reduce:transition-none"
          : docked || studio
            ? "relative flex-1"
            : // A long draft takes its room from here before it scrolls.
              "relative shrink-[999] grow-0 basis-[calc(73.5%-3.25rem)] [@media(max-height:35rem)]:basis-2/5",
      )}
    >
      <div
        data-first-title
        inert={picking || docked || crowded}
        className={cn(
          "transition-[opacity,translate] duration-200 ease-ui-out motion-reduce:transition-none",
          (picking || docked || crowded) && "-translate-y-2 opacity-0",
        )}
      >
        <h2 className="text-balance text-display-sm font-normal tracking-tight text-foreground [text-shadow:0_0_26px_var(--background),0_0_10px_var(--background)] @xl:text-[length:calc(var(--text-display-sm)*1.25)] @xl:leading-tight">
          {t(($) => $.title)}
        </h2>
        <div className="mt-1.5 text-label text-muted-foreground [&>div]:align-middle [text-shadow:0_0_12px_var(--background)]">
          {weave(sentence, { agent: agentPart, project: projectPart })}
        </div>
        {options.firstTime && (
          <p className="mx-auto mt-1 max-w-md text-caption text-muted-foreground [text-shadow:0_0_12px_var(--background)]">
            {tChat(($) => $.empty_state.first_time_actions)}
          </p>
        )}
      </div>
      {choosable && (picking || lookedId !== "") && (
        <AgentBand
          open={picking}
          agents={options.agents}
          currentId={agent.id}
          lookedId={lookedId}
          onLook={onLook}
          onClose={close}
          onChoose={(chosen) => {
            onPickingChange(false);
            options.onChooseAgent(chosen);
          }}
        />
      )}
    </div>
  );
}
