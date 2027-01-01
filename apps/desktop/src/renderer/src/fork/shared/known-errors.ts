// The main process speaks English, to agents as much as to people. What a
// person can meet on screen is said again here in their language.

import type { WorkbenchT } from "./workbench-t";

type Words = (t: WorkbenchT, found: string[]) => string;

const KNOWN: [RegExp, Words][] = [
  [/^This terminal target no longer exists$/, (t) => t(($) => $.known.no_target)],
  [/^Linear refused the key$/, (t) => t(($) => $.known.linear_refused)],
  [/^This computer cannot keep a key safely$/, (t) => t(($) => $.known.no_keychain)],
  [/^Connect (\w+) first$/, (t, [name]) => t(($) => $.known.connect_first, { name })],
  [/^(\w+) answered (\d+)$/, (t, [name, code]) => t(($) => $.known.answered, { name, code })],
  [/^It stopped while starting$/, (t) => t(($) => $.known.app_gone)],
  [/^It did not answer within (\d+) minutes$/, (t, [minutes]) => t(($) => $.known.app_silent, { minutes })],
  [/^It stopped by itself$/, (t) => t(($) => $.known.app_ended)],
  [/^Stopped after (\d+) minutes without a visit$/, (t, [minutes]) => t(($) => $.known.app_idle, { minutes })],
  [/^(\w+ [\w-]+) failed$/, (t, [step]) => t(($) => $.known.step_failed, { step })],
  [/^Stop it first$/, (t) => t(($) => $.known.stop_first)],
  [/^Its commits are not on this (?:Mac|device) yet\.$/, (t) => t(($) => $.known.no_commits)],
  [/^The branch it goes to is not on this (?:Mac|device)\.$/, (t) => t(($) => $.known.no_base)],
  [/^No repository on this (?:Mac|device) has its code\.$/, (t) => t(($) => $.known.no_repo)],
  [/^Not a regular file$/, (t) => t(($) => $.known.not_file)],
  [/^A git cache has no working tree$/, (t) => t(($) => $.known.no_tree)],
];

/** What went wrong, without the name of the channel Electron puts in front. */
export const reasonOf = (error: Error): string =>
  error.message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, "");

/** A reason in the person's language when it is one of ours, else as it came. */
export function explain(t: WorkbenchT, reason: string | Error): string {
  const text = typeof reason === "string" ? reason : reasonOf(reason);
  for (const [pattern, words] of KNOWN) {
    const match = pattern.exec(text);
    if (match) return words(t, match.slice(1));
  }
  return text;
}
