// Keys an agent names, such as `Enter` or `Shift+Tab`, as Electron sends them.

export type KeyModifier = "alt" | "control" | "meta" | "shift";

export interface PageKey {
  keyCode: string;
  modifiers: KeyModifier[];
  /** What the key writes. Nothing for a shortcut. */
  text?: string;
  /** macOS leaves these shortcuts to the app, so the page never sees them. */
  edit?: "selectAll" | "undo";
}

const MODIFIERS: Record<string, KeyModifier> = {
  alt: "alt",
  option: "alt",
  control: "control",
  ctrl: "control",
  meta: "meta",
  cmd: "meta",
  command: "meta",
  shift: "shift",
};

const NAMED: Record<string, string> = {
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  escape: "Escape",
  esc: "Escape",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
};
const WRITES: Record<string, string> = { Enter: "\r", Space: " " };
const EDITS: Record<string, PageKey["edit"]> = { a: "selectAll", z: "undo" };

function codeOf(name: string): string | null {
  const lower = name.toLowerCase();
  const arrow = /^(?:arrow)?(up|down|left|right)$/.exec(lower)?.[1];
  if (arrow) return arrow[0]!.toUpperCase() + arrow.slice(1);
  if (NAMED[lower]) return NAMED[lower];
  if (/^f([1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();
  return [...name].length === 1 ? name : null;
}

/** Null when a name is not a key. */
export function parseKey(combo: string): PageKey | null {
  // A plus sign is a key too: `Shift++`.
  const [, held = "", name = ""] = /^((?:[^+]+\+)*)(.+)$/s.exec(combo) ?? [];
  const modifiers: KeyModifier[] = [];
  for (const part of held.split("+").filter(Boolean)) {
    const modifier = MODIFIERS[part.trim().toLowerCase()];
    if (!modifier) return null;
    modifiers.push(modifier);
  }
  const keyCode = codeOf(name);
  if (!keyCode) return null;
  const shortcut = modifiers.some((modifier) => modifier !== "shift");
  const written = WRITES[keyCode] ?? ([...keyCode].length === 1 ? keyCode : undefined);
  const edit = modifiers.length === 1 && modifiers[0] === "meta" ? EDITS[keyCode.toLowerCase()] : undefined;
  return {
    keyCode,
    modifiers,
    ...(written && !shortcut ? { text: modifiers.length ? written.toUpperCase() : written } : {}),
    ...(edit ? { edit } : {}),
  };
}
