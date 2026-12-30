"use client";

import type { Ref } from "react";
import type { Agent } from "@multica/core/types";
import type { LampSpot, SceneLamp } from "../scene-props";

/** An agent at work, or waiting for the person, seen from the first message. */
export interface HallLamp extends SceneLamp {
  agent: Agent;
}

export interface HallHandle {
  /** Follows the scene, frame by frame. */
  move: (spots: readonly LampSpot[]) => void;
}

const NONE: readonly HallLamp[] = [];

/** Who to show in the hall: those who wait first, never the agent being talked to. */
export function useHallLamps(_options: { enabled: boolean; agentId: string }): readonly HallLamp[] {
  return NONE;
}

/** The names under the lamps, and what a click on one offers. */
export function HallLights(_props: {
  ref: Ref<HallHandle>;
  lamps: readonly HallLamp[];
  /** Something covers the hall: the choice of an agent, the open box, a long draft. */
  hidden: boolean;
  onTalk: (agent: Agent) => void;
}) {
  return null;
}
