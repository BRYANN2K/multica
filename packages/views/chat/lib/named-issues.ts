/** A task the chat talks about: its id when an answer mentioned it, else its identifier. */
export type NamedIssueRef = string;

interface Message {
  id: string;
  role: string;
  content: string;
  message_kind?: string;
}

const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;
const MENTION = /\[((?:\\.|[^\]\\])*)\]\(mention:\/\/issue\/([0-9a-f-]{36})\)/gi;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function refsIn(content: string, identifier: RegExp | null, ids: Map<string, string>): NamedIssueRef[] {
  const text = content.replace(CODE, " ");
  const found: { at: number; ref: string }[] = [];
  const rest = text.replace(MENTION, (whole, label: string, id: string, at: number) => {
    ids.set(label.trim(), id);
    found.push({ at, ref: id });
    return " ".repeat(whole.length);
  });
  if (identifier) {
    for (const match of rest.matchAll(identifier)) found.push({ at: match.index, ref: match[0] });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.ref);
}

/**
 * The tasks each answer is the last to name, so a chat shows each one once.
 * Code and addresses are not read: `feat/ABC-1-x` names a branch, not a task.
 */
export function placeNamedIssues(
  messages: readonly Message[],
  prefix: string | undefined,
): Map<string, NamedIssueRef[]> {
  const identifier = prefix ? new RegExp(`(?<![\\w/.-])${escape(prefix)}-\\d+(?![\\w-])`, "g") : null;
  const ids = new Map<string, string>();
  const answers = messages
    .filter((m) => m.role === "assistant" && m.message_kind !== "wakeup")
    .map((m) => ({ id: m.id, refs: refsIn(m.content, identifier, ids) }));
  const last = new Map<string, string>();
  const named = answers.map(({ id, refs }) => {
    const known = [...new Set(refs.map((ref) => ids.get(ref) ?? ref))];
    for (const ref of known) last.set(ref, id);
    return { id, refs: known };
  });
  const placed = new Map<string, NamedIssueRef[]>();
  for (const { id, refs } of named) {
    const here = refs.filter((ref) => last.get(ref) === id);
    if (here.length > 0) placed.set(id, here);
  }
  return placed;
}
