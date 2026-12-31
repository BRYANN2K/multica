import type { Agent, AgentLight } from "@multica/core/types";

/** The color the person gave the agent's light, if any. */
export const chosenHue = (agent: Agent): number | undefined => (agent as Agent & { light?: AgentLight | null }).light?.hue;
