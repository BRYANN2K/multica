const TITLE_LENGTH = 80;

export const quoteBlock = (text: string): string =>
  `${text.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")}\n\n`;

const titleFrom = (text: string): string => {
  // A heading, list or bold mark at the start of the line is not part of the name.
  const first = text.trim().split("\n")[0]!.replace(/^\s*(#{1,6}|[-*>]|\d+\.)\s+/, "").replaceAll("**", "").trim();
  return first.length > TITLE_LENGTH ? `${first.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : first;
};

/** A task from words typed but not sent: one short line is all title. */
export function issueDraftFromPrompt(text: string) {
  const all = text.trim();
  const title = titleFrom(all);
  return { initial_title: title, initial_description: title === all ? "" : all };
}

/** A task from a passage of an answer: its first line names it, the link leads back. */
export function issueDraftFrom(quote: string, link: string) {
  return { initial_title: titleFrom(quote), initial_description: `${quoteBlock(quote)}${link}` };
}
