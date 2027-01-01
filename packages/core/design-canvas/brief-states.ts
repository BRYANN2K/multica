/**
 * Pure helpers for the design documents view: extract frame links mentioned in
 * a task and parse explicit expected states when the task description lists
 * them. Never invents frames or states that the task data does not mention.
 */
import { parseCanvasLocation } from "./index";

const URL_IN_TEXT = /https?:\/\/[^\s<>)\]"'`]+/g;

/**
 * Unique frame IDs linked from the task's own text (description, comments,
 * etc.) that belong to `canvasUrl`'s origin, in order of first appearance.
 */
export function extractTaskFrameRefs(
  texts: readonly (string | null | undefined)[],
  canvasUrl: string,
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(URL_IN_TEXT)) {
      // Strip common trailing punctuation from prose URLs.
      const raw = match[0].replace(/[.,;:!?]+$/, "");
      const loc = parseCanvasLocation(raw, canvasUrl);
      if (!loc?.frameId || seen.has(loc.frameId)) continue;
      seen.add(loc.frameId);
      ordered.push(loc.frameId);
    }
  }
  return ordered;
}

export interface BriefScreenExpectation {
  /** Screen name or code as written in the task's brief (e.g. "S1", "Home"). */
  screen: string;
  /** Expected states explicitly listed for that screen in the brief. */
  states: string[];
}

const SCREEN_BULLET = /^[-*]\s+\*\*([^*]{1,80})\*\*\s*(?:[:—–-]\s*|\s+states?\s*[:—–-]\s*)(.+)$/i;
const SCREEN_TABLE = /^\|\s*([^|]{1,80})\s*\|\s*([^|]{1,240})\s*\|$/;

function splitStates(raw: string): string[] {
  // Ignore plain prose sentences that are clearly not state lists.
  const trimmed = raw.trim().replace(/\.$/, "");
  if (!trimmed || trimmed.length > 220) return [];
  const parts = trimmed
    .split(/[,;/·•]/)
    .map((part) => part.replace(/^\*\*|\*\*$/g, "").trim())
    .filter((part) => part.length > 0 && part.length <= 48 && part.split(/\s+/).length <= 5);
  // Require at least 2 comma/separator-delimited states to avoid false positives on prose bullets.
  return parts.length >= 2 ? parts : [];
}

/**
 * Parses explicit screen-to-states declarations from a task description when
 * present, e.g.:
 * - `- **S1 · List**: Default, Empty, Loading, Error`
 * - `| S1 · List | Default, Empty, Loading |`
 *
 * Returns an empty list when the task description does not declare screen states.
 */
export function parseBriefExpectedStates(description: string | null | undefined): BriefScreenExpectation[] {
  if (!description) return [];
  const expectations: BriefScreenExpectation[] = [];
  const seen = new Set<string>();

  for (const rawLine of description.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^\|?\s*[-:]+\s*\|/.test(line)) continue;

    let screen = "";
    let rest = "";
    const bullet = SCREEN_BULLET.exec(line);
    if (bullet) {
      screen = bullet[1]!.trim();
      rest = bullet[2]!.trim();
    } else {
      const row = SCREEN_TABLE.exec(line);
      if (row) {
        screen = row[1]!.replace(/\*\*/g, "").trim();
        rest = row[2]!.trim();
      }
    }
    if (!screen || !rest) continue;
    // Skip criterion lines like `AC-1`.
    if (/^AC-\d+$/i.test(screen)) continue;

    const states = splitStates(rest);
    if (states.length === 0) continue;

    const key = screen.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    expectations.push({ screen, states });
  }
  return expectations;
}

export interface FrameStateStatus {
  state: string;
  present: boolean;
}

function normalizeMatch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function frameMatchesScreen(frameName: string, screen: string): boolean {
  const f = normalizeMatch(frameName);
  const s = normalizeMatch(screen);
  if (!f || !s) return false;
  if (f === s || f.startsWith(`${s} `) || s.startsWith(`${f} `)) return true;
  // Match leading screen code token like "S1" in "S1 · Order list" vs "S1".
  const firstFrameToken = f.split(" ")[0] ?? "";
  const firstScreenToken = s.split(" ")[0] ?? "";
  return (
    firstFrameToken.length >= 2 &&
    firstFrameToken === firstScreenToken &&
    /\d/.test(firstFrameToken)
  );
}

/**
 * Matches brief-declared expected states to one frame. A state counts as
 * present when the frame's own name or another frame of the same screen on the
 * canvas mentions that state, or for the first/base state when the frame itself
 * exists.
 */
export function matchBriefStatesForFrame(
  frameName: string,
  expectations: readonly BriefScreenExpectation[],
  allFrameNames: readonly string[],
): FrameStateStatus[] {
  const expectation = expectations.find((item) => frameMatchesScreen(frameName, item.screen));
  if (!expectation) return [];

  const screenFrames = allFrameNames.filter((name) => frameMatchesScreen(name, expectation.screen));
  const haystack = screenFrames.map(normalizeMatch);

  return expectation.states.map((state, index) => {
    const needle = normalizeMatch(state);
    if (!needle) return { state, present: false };
    // Exact state token present in any variant frame for this screen.
    const explicit = haystack.some((name) => name.includes(needle));
    // If only the base frame exists and the state is the first listed state (base state),
    // treat it as covered by the frame itself when no sibling specifically contradicts it.
    const baseCovered = index === 0 && screenFrames.length > 0;
    return { state, present: explicit || baseCovered };
  });
}
