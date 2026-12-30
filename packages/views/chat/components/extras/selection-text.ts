const TITLE_LENGTH = 80;

export const quoteBlock = (text: string): string =>
  `${text.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")}\n\n`;

/** A task from a passage of an answer: its first line names it, the link leads back. */
export function issueDraftFrom(quote: string, link: string) {
  const first = quote.trim().split("\n")[0]!.trim();
  const title = first.length > TITLE_LENGTH ? `${first.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : first;
  return { initial_title: title, initial_description: `${quoteBlock(quote)}${link}` };
}
