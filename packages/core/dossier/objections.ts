/**
 * An objection is one quoted line of the section it is about:
 *
 *     > Objection 1 (open) **Ada**: the same text sent again changes nothing
 *
 * The word in brackets is open or settled. People can write, change or remove
 * one by hand, and may leave the number out. The server reads and writes the
 * same line (`server/internal/dossier/objection.go`), and answers in the same
 * quote, `> Answer **Ben**: the second one is refused`; the shared cases are in
 * `objection-cases.json`.
 */
import { scanLines, trimBlank, type DossierSection } from "./format";
import { unescapeMarkdown } from "./kinds";

export interface DossierObjection {
  /** Names it when it is settled. */
  number: number;
  settled: boolean;
  by: string;
  text: string;
  /** What was replied. It settles nothing. */
  answers?: { by: string; text: string }[];
}

const OBJECTION = /^ {0,3}>[ \t]*Objection(?:[ \t]+(\d{1,4}))?[ \t]*\\?\([ \t]*(open|settled)[ \t]*\\?\)[ \t]*\*\*((?:\\.|[^*\\])+)\*\*[ \t]*[:：]?[ \t]*(.*)$/i;
const ANSWER = /^ {0,3}>[ \t]*Answer[ \t]*\*\*((?:\\.|[^*\\])+)\*\*[ \t]*[:：]?[ \t]*(.*)$/i;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const words = (text: string) => unescapeMarkdown(text).trim();

/** The objections of a section, and what it says without them. */
export function splitObjections(body: string): { objections: DossierObjection[]; rest: string } {
  const objections: DossierObjection[] = [];
  const rest: string[] = [];
  let open = false;
  scanLines(body, (raw, _at, fenced) => {
    const line = raw.replace(/\r$/, "");
    const found = fenced ? null : OBJECTION.exec(line);
    if (found) {
      objections.push({ number: Number(found[1] ?? 0), settled: found[2]!.toLowerCase() === "settled", by: words(found[3]!), text: words(found[4]!) });
      open = true;
      return;
    }
    // A quote that goes on belongs to it.
    const more = fenced || !open ? null : QUOTE.exec(line);
    if (more) {
      const last = objections.at(-1)!;
      const answer = ANSWER.exec(line);
      const to = last.answers?.at(-1) ?? last;
      if (answer) (last.answers ??= []).push({ by: words(answer[1]!), text: words(answer[2]!) });
      else to.text = `${to.text} ${words(more[1]!)}`.trim();
      return;
    }
    open = false;
    rest.push(raw);
  });
  if (objections.length === 0) return { objections, rest: body };
  const used = new Set<number>();
  for (const o of objections) {
    if (used.has(o.number)) o.number = 0;
    else if (o.number > 0) used.add(o.number);
  }
  let next = 1;
  for (const o of objections) {
    if (o.number > 0) continue;
    while (used.has(next)) next++;
    o.number = next;
    used.add(next);
  }
  return { objections, rest: trimBlank(rest.join("\n").replace(/\n{3,}/g, "\n\n")) };
}

export const openObjections = ({ body }: Pick<DossierSection, "body">): DossierObjection[] =>
  splitObjections(body).objections.filter((o) => !o.settled);
