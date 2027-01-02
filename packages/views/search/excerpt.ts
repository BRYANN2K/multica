import { stripChannelMediaMarkers } from "@multica/core/types";
import { stripMentionMarkdown } from "../issues/utils/strip-mention-markdown";

/**
 * The words of an excerpt, without the marks they were written with. It is cut
 * out of a longer text at both ends, so a mark can be there by half.
 */
export function plainExcerpt(excerpt: string): string {
  return (
    stripChannelMediaMarkers(stripMentionMarkdown(excerpt))
      // Attributes of a heading, whole or cut: {#key .kind}
      .replace(/^(\.\.\.)[^{}\n]*[#.][\w-]+\}/, "$1")
      .replace(/\s*\{[#.][^{}\n]*(?:\}|(?=\.\.\.$))/g, "")
      .replace(/!\[([^\]]*)\]\([^)]*\)?/g, "$1")
      .replace(/(?<!\\)\[([^\]]+)\]\([^)\s]*\)?/g, "$1")
      .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
      .replace(/<\/?[a-z][^<>\n]*>/gi, " ")
      // The fence of a code block with its language, the rule of a table.
      .replace(/^\s*(?:`{3,}|~{3,}).*$/gm, " ")
      .replace(/^[ \t]*\|?[ \t]*:?-{3,}[-:| \t]*$/gm, " ")
      .replace(/^(\.\.\.)?[ \t]*(?:>[ \t]*)*(?:#{1,6}(?=\s|$)|[-*+](?=\s)(?:[ \t]+\[[ xX]\](?=\s))?)/gm, "$1")
      .replace(/^(\.\.\.)?[ \t]*>+/gm, "$1")
      .replace(/[*`]+|~~/g, "")
      // An underscore inside a word is part of its name.
      .replace(/(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, "")
      .replace(/\\([!-/:-@[-`{-~])/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  );
}
