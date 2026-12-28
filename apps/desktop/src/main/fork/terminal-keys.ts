// Keys an agent can name instead of writing escape sequences.

const ARROWS: Record<string, string> = { up: "A", down: "B", right: "C", left: "D", home: "H", end: "F" };
const KEYS: Record<string, string> = {
  enter: "\r",
  tab: "\t",
  "shift-tab": "\x1b[Z",
  esc: "\x1b",
  escape: "\x1b",
  space: " ",
  backspace: "\x7f",
  delete: "\x1b[3~",
  pageup: "\x1b[5~",
  pagedown: "\x1b[6~",
};

/** Null when a name is not a key. */
export function encodeKeys(names: string[], applicationCursor: boolean): string[] | null {
  const encoded: string[] = [];
  for (const raw of names) {
    const name = raw.toLowerCase();
    const control = /^ctrl-([a-z])$/.exec(name)?.[1];
    if (control) encoded.push(String.fromCharCode(control.charCodeAt(0) - 96));
    else if (ARROWS[name]) encoded.push(`\x1b${applicationCursor ? "O" : "["}${ARROWS[name]}`);
    else if (KEYS[name]) encoded.push(KEYS[name]);
    // A single character is its own key, as in menus that say "press q".
    else if ([...raw].length === 1) encoded.push(raw);
    else return null;
  }
  return encoded;
}
