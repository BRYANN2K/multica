// What is particular to handing over a terminal.

import type { Agent } from "@multica/core/types";

/** A program and an agent that share a name belong together: `burner` is Burner's. */
export function agentForProgram(agents: Agent[], program: string): Agent | null {
  const name = program.toLowerCase();
  return (name && agents.find((agent) => agent.name.toLowerCase() === name)) || null;
}

export function handOverMessage(task: string, termId: string, program: string): string {
  return [
    task,
    "",
    "---",
    `Do this in the terminal I have open: \`${termId}\`${program ? `, where \`${program}\` is running` : ""}.`,
    "Use the `multica-terminal` command: `read` the screen, then `keys` and `send`. Do not open another terminal or run the program elsewhere: I am watching this one.",
    "If I start typing, stop and use `wait --control` until I hand it back.",
  ].join("\n");
}
