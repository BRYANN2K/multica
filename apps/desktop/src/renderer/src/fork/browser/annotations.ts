import type { ForkBrowserTabAnnotation } from "@shared/fork-workbench";

function source({ componentName, sourceFile, sourceLine }: ForkBrowserTabAnnotation): string {
  if (!componentName) return "";
  const file = sourceFile ? ` in ${sourceFile}${sourceLine ? `:${sourceLine}` : ""}` : "";
  return ` (${componentName}${file})`;
}

/** Page notes as text an agent can act on. */
export function annotationsToMarkdown(items: ForkBrowserTabAnnotation[]): string {
  const notes = items.map((item, index) =>
    [
      `**${index + 1}. \`<${item.tag}>\`**${source(item)}`,
      "",
      item.note,
      "",
      `- Page: ${item.url}`,
      `- Selector: \`${item.selector}\``,
      ...(item.text ? [`- Text: ${item.text.replace(/\s+/g, " ").slice(0, 140)}`] : []),
    ].join("\n"),
  );
  return `### Notes on the page\n\n${notes.join("\n\n")}\n`;
}
