// A whole file as highlighted code. Lines are grouped into blocks the browser
// skips while they are off screen, so text selection still spans the file.

import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import { highlightToLines, languageForPath } from "@multica/views/common/split-diff";

const LINE = 20;
const BLOCK = 100;
/** Past this size colouring a file costs more than it helps. */
const MAX_HIGHLIGHT = 600_000;
const MAX_MATCHES = 5000;

export interface CodeMatch {
  line: number;
  column: number;
}

export interface CodeViewHandle {
  scrollToLine: (line: number) => void;
}

export function findMatches(lines: string[], query: string): CodeMatch[] {
  const wanted = query.toLowerCase();
  const matches: CodeMatch[] = [];
  if (!wanted) return matches;
  for (const [index, text] of lines.entries()) {
    const line = text.toLowerCase();
    for (let at = line.indexOf(wanted); at >= 0; at = line.indexOf(wanted, at + wanted.length)) {
      matches.push({ line: index + 1, column: at });
      if (matches.length >= MAX_MATCHES) return matches;
    }
  }
  return matches;
}

/** The DOM range of `length` characters starting at `offset` in an element's text. */
function textRange(element: Element, offset: number, length: number): Range | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let passed = 0;
  let started = false;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const end = passed + node.length;
    if (!started && offset < end) {
      range.setStart(node, offset - passed);
      started = true;
    }
    if (started && offset + length <= end) {
      range.setEnd(node, offset + length - passed);
      return range;
    }
    passed = end;
  }
  return null;
}

export function CodeView({
  ref,
  path,
  lines,
  selection,
  onSelect,
  matches,
  matchLength,
  current,
}: {
  ref: Ref<CodeViewHandle>;
  path: string;
  lines: string[];
  selection: [number, number] | null;
  /** `extend` keeps the other end of the selection (Shift). */
  onSelect: (line: number, extend: boolean) => void;
  matches: CodeMatch[];
  matchLength: number;
  current: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const gutter = `${String(lines.length).length + 3}ch`;
  const widest = useMemo(
    () => lines.reduce((max, line) => Math.max(max, line.length + 7 * (line.split("\t").length - 1)), 0),
    [lines],
  );
  const blocks = useMemo(() => {
    const text = lines.join("\n");
    const html = text.length <= MAX_HIGHLIGHT ? highlightToLines(text, languageForPath(path)) : null;
    return Array.from({ length: Math.ceil(lines.length / BLOCK) }, (_, i) => ({
      first: i * BLOCK + 1,
      count: Math.min(BLOCK, lines.length - i * BLOCK),
      html: html?.slice(i * BLOCK, (i + 1) * BLOCK).join("\n"),
      text: lines.slice(i * BLOCK, (i + 1) * BLOCK).join("\n"),
    }));
  }, [lines, path]);

  useImperativeHandle(ref, () => ({
    scrollToLine: (line) => {
      const element = scroller.current;
      if (element) element.scrollTop = Math.max(0, (line - 1) * LINE - element.clientHeight / 3);
    },
  }));

  useEffect(() => {
    const root = scroller.current;
    if (!root || matches.length === 0) return;
    const code = root.querySelectorAll("[data-code-block]");
    const ranges = matches.map(({ line, column }) => {
      const block = Math.floor((line - 1) / BLOCK);
      const before = lines.slice(block * BLOCK, line - 1).reduce((sum, text) => sum + text.length + 1, 0);
      return code[block] ? textRange(code[block], before + column, matchLength) : null;
    });
    const found = ranges.filter((range): range is Range => range !== null);
    CSS.highlights.set("fork-find", new Highlight(...found));
    const active = ranges[current];
    if (active) CSS.highlights.set("fork-find-current", new Highlight(active));
    return () => {
      CSS.highlights.delete("fork-find");
      CSS.highlights.delete("fork-find-current");
    };
  }, [matches, matchLength, current, lines, blocks]);

  const lineAt = (event: { clientY: number }) => {
    const element = scroller.current!;
    const y = event.clientY - element.getBoundingClientRect().top + element.scrollTop;
    return Math.min(lines.length, Math.max(1, Math.floor(y / LINE) + 1));
  };

  return (
    <div
      ref={scroller}
      tabIndex={-1}
      className="transcript-code min-h-0 flex-1 overflow-auto font-mono text-caption leading-5 outline-none"
    >
      <style>{`::highlight(fork-find){background:color-mix(in oklab,var(--warning) 35%,transparent)}::highlight(fork-find-current){background:var(--warning);color:var(--background)}`}</style>
      <div className="relative" style={{ minWidth: `calc(${gutter} + ${widest + 4}ch)`, height: lines.length * LINE + 240 }}>
        {selection ? (
          <div
            aria-hidden
            className="absolute inset-x-0 bg-brand/10 shadow-[inset_2px_0_0_var(--brand)]"
            style={{ top: (selection[0] - 1) * LINE, height: (selection[1] - selection[0] + 1) * LINE }}
          />
        ) : null}
        {blocks.map((block) => (
          <div
            key={block.first}
            className="relative flex [content-visibility:auto]"
            style={{ height: block.count * LINE, containIntrinsicHeight: block.count * LINE }}
          >
            <pre
              aria-hidden
              className="sticky left-0 z-10 shrink-0 cursor-pointer bg-page-canvas pr-3 text-right text-faint-foreground select-none hover:text-muted-foreground"
              style={{ width: gutter }}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                dragging.current = true;
                onSelect(lineAt(event), event.shiftKey);
              }}
              onPointerMove={(event) => {
                if (dragging.current) onSelect(lineAt(event), true);
              }}
              onPointerUp={() => {
                dragging.current = false;
              }}
            >
              {Array.from({ length: block.count }, (_, i) => block.first + i).join("\n")}
            </pre>
            {block.html === undefined ? (
              <pre data-code-block className="[tab-size:4]">
                {block.text}
              </pre>
            ) : (
              // lowlight output only: the serializer escapes the file's text.
              <pre data-code-block className="hljs [tab-size:4]" dangerouslySetInnerHTML={{ __html: block.html }} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
