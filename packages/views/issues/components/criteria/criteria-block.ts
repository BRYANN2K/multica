import { cells, type VerdictTableWords } from "@multica/core/issues/criteria";
import { readSpecCriteria } from "@multica/core/issues/proofs";

const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
/** What the Criteria section does not show: a tick, a link, a picture, a tag. */
const WOULD_BE_LOST = /!\[|\]\(|\]\[|<[a-z!/]|^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]/im;
/** A quote or a rule at the margin belongs to the text, not to the item above. */
const NOT_A_CONTINUATION = /^ {0,3}(?:>|(?:-{3,}|\*{3,}|_{3,})\s*$)/;

/**
 * The description as it is read when the Criteria section already shows its
 * criteria: the block and its heading are left out. Null when the criteria are
 * not one clean block, and then nothing is hidden. Never to be saved.
 */
export function withoutCriteriaBlock(description: string, table: VerdictTableWords): string | null {
  const stated = readSpecCriteria(description, table).length;
  if (stated === 0) return null;

  const lines = description.split("\n");
  const starts = [0];
  let fence = "";
  lines.forEach((line, at) => {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence)) fence = "";
    } else if (mark) fence = mark;
    else if (at > 0 && HEADING.test(line)) starts.push(at);
  });

  const holding = starts
    .map((from, i) => ({ from, to: starts[i + 1] ?? lines.length }))
    .map((s) => ({ ...s, body: lines.slice(HEADING.test(lines[s.from]!) ? s.from + 1 : s.from, s.to) }))
    .map((s) => ({ ...s, count: readSpecCriteria(s.body.join("\n"), table).length }))
    .filter((s) => s.count > 0);
  const block = holding[0];
  if (holding.length !== 1 || !block || block.count !== stated) return null;
  if (!isCleanBlock(block.body, table)) return null;

  return [...lines.slice(0, block.from), ...lines.slice(block.to)]
    .join("\n")
    .replace(/^\s*\n/, "")
    .trimEnd();
}

/** One list or one two-column table, every line of it shown by the section. */
function isCleanBlock(body: string[], table: VerdictTableWords): boolean {
  const text = body.join("\n").trim();
  if (WOULD_BE_LOST.test(text)) return false;
  const seen = new Set<string>();
  /** False when a criterion is named twice: the second sentence is not shown. */
  const take = (found: { id: string }[]) =>
    found.every(({ id }) => !seen.has(id) && !!seen.add(id));

  if (text.startsWith("|")) {
    const [titles, rule, ...rows] = text.split("\n");
    return rows.every((row) => {
      if (!row.trim().startsWith("|") || cells(row)?.length !== 2) return false;
      const found = readSpecCriteria([titles, rule, row].join("\n"), table);
      return found.length > 0 && take(found);
    });
  }

  let indent: number | null = null;
  let afterBlank = false;
  for (const line of body) {
    if (line.trim() === "") {
      afterBlank = true;
      continue;
    }
    if (FENCE.test(line) || line.trim().startsWith("|")) return false;
    const depth = line.length - line.trimStart().length;
    const found = readSpecCriteria(line.trimStart(), table);
    if (found.length > 0) {
      if (!take(found)) return false;
      indent = depth;
    } else if (indent === null) return false;
    else if (depth <= indent && (afterBlank || LIST_ITEM.test(line) || NOT_A_CONTINUATION.test(line))) {
      return false;
    }
    afterBlank = false;
  }
  return true;
}
