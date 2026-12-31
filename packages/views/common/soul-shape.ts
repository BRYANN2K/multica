/** How many points draw an agent's light. */
export const SOUL_POINTS = 2600;

const GOLDEN = 0.6180339887498949;
const TAU = Math.PI * 2;
const LETTERS = 26;
const KEPT = 64;

/** One standing wave on a sphere per letter, as [degree, order]. */
const WAVES: readonly (readonly [number, number])[] = (() => {
  const waves: [number, number][] = [];
  for (let degree = 2; waves.length < LETTERS; degree++) {
    for (let order = degree; order >= 0 && waves.length < LETTERS; order--) waves.push([degree, order]);
  }
  return waves;
})();

/** The associated Legendre polynomial, by its upward recurrence. */
function legendre(degree: number, order: number, x: number): number {
  const side = Math.sqrt(Math.max(0, 1 - x * x));
  let before = 1;
  for (let i = 1; i <= order; i++) before *= (2 * i - 1) * side;
  if (degree === order) return before;
  let value = x * (2 * order + 1) * before;
  for (let i = order + 2; i <= degree; i++) {
    const next = ((2 * i - 1) * x * value - (i + order - 1) * before) / (i - order);
    before = value;
    value = next;
  }
  return value;
}

/** Each wave's own peak, so that no letter outweighs another. */
const PEAKS = WAVES.map(([degree, order]) => {
  let peak = 0;
  for (let i = 0; i <= 200; i++) peak = Math.max(peak, Math.abs(legendre(degree, order, -1 + i / 100)));
  return peak;
});

function lettersOf(name: string): number[] {
  const letters = [...name.normalize("NFKD").toLowerCase()]
    .filter((char) => /[\p{L}\p{N}]/u.test(char))
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code > 96 && code < 123 ? code - 97 : (code * 7 + 3) % LETTERS;
    });
  return letters.length > 0 ? letters : [0];
}

function hashOf(letters: readonly number[]): number {
  let hash = 2166136261;
  for (const letter of letters) hash = Math.imul(hash ^ (letter + 1), 16777619) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 15), 2246822519) >>> 0;
  return (hash ^ (hash >>> 13)) >>> 0;
}

/** The number the letters of a name stand for: it picks what nobody chose. */
export function letterHashOf(name: string): number {
  return hashOf(lettersOf(name));
}

/** How many ways there are to lay the threads. */
export const SOUL_WEAVES = 5;

/** Where the points sit on the sphere: as [cosine of the polar angle, azimuth]. */
type Weave = (index: number) => readonly [number, number];

function weaveOf(hash: number, kind: number): Weave {
  const lines = 7 + ((hash >>> 4) % 6);
  const turns = 5 + ((hash >>> 16) % 6);
  switch (kind) {
    case 0: // rings
      return (i) => [
        Math.cos((((i % lines) + 0.75) / (lines + 0.5)) * Math.PI),
        (Math.floor(i / lines) / (SOUL_POINTS / lines)) * TAU,
      ];
    case 1: // ribs
      return (i) => [
        Math.cos(((Math.floor(i / lines) + 0.5) / (SOUL_POINTS / lines)) * Math.PI),
        ((i % lines) / lines) * TAU,
      ];
    case 2: // one thread
      return (i) => {
        const along = (i + 0.5) / SOUL_POINTS;
        return [1 - 2 * along, along * turns * 2 * TAU];
      };
    case 3: {
      // two crossed bundles
      const strands = lines >> 1;
      return (i) => {
        const strand = i % (strands * 2);
        const along = (Math.floor(i / (strands * 2)) + 0.5) / (SOUL_POINTS / (strands * 2));
        return [Math.cos(along * Math.PI), ((strand >> 1) / strands) * TAU + (strand & 1 ? 1 : -1) * along * Math.PI * 1.2];
      };
    }
    default: // small cells
      return (i) => {
        const cell = Math.floor(i / 6) * 6;
        const corner = ((i % 6) / 6) * TAU;
        const size = 0.055;
        const x = Math.max(-1, Math.min(1, 1 - (2 * (cell + 3)) / SOUL_POINTS + Math.cos(corner) * size));
        return [x, cell * GOLDEN * TAU + (Math.sin(corner) * size) / Math.max(0.2, Math.sqrt(1 - x * x))];
      };
  }
}

function build(name: string, seed: number, chosenWeave: number | undefined): Float32Array {
  const letters = lettersOf(name);
  const named = hashOf(letters);
  // Seed 0 is the body the letters make by themselves; any other one stirs it.
  const hash = seed > 0 ? hashOf([...letters, LETTERS + seed]) : named;
  const turned = (place: number) => (seed > 0 ? (hashOf([seed, place]) % 1000) / 1000 : 0);
  const terms = letters.map((letter, place) => ({
    degree: WAVES[letter]![0],
    order: WAVES[letter]![1],
    weight: (1 + turned(place) * 0.9) / (PEAKS[letter]! * (place + 1) ** 0.55),
    phase: (letter / LETTERS) * TAU + place * 2.4 + turned(place + LETTERS) * TAU,
  }));
  const wave = (x: number, azimuth: number) =>
    terms.reduce((sum, term) => sum + term.weight * legendre(term.degree, term.order, x) * Math.cos(term.order * azimuth + term.phase), 0);
  let peak = 0;
  for (let i = 0; i < 900; i++) peak = Math.max(peak, Math.abs(wave(1 - (2 * (i + 0.5)) / 900, i * GOLDEN * TAU)));

  // The threads stay those of the letters whatever the seed, unless chosen.
  const weave = weaveOf(hash, chosenWeave ?? named % SOUL_WEAVES);
  const tilt = (((hash >>> 9) % 100) / 100 - 0.5) * 1.5;
  const depth = 0.34 + 0.16 * (((hash >>> 20) % 100) / 100);
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const points = new Float32Array(SOUL_POINTS * 3);
  for (let i = 0; i < SOUL_POINTS; i++) {
    const [x, azimuth] = weave(i);
    const radius = (1 + (depth * wave(x, azimuth)) / (peak || 1)) / (1 + depth * 0.45);
    const side = Math.sqrt(Math.max(0, 1 - x * x)) * radius;
    const across = Math.cos(azimuth) * side;
    const up = x * radius;
    points[i * 3] = across * cos - up * sin;
    points[i * 3 + 1] = across * sin + up * cos;
    points[i * 3 + 2] = Math.sin(azimuth) * side;
  }
  return points;
}

const kept = new Map<string, Float32Array>();

/** What one body is known by. */
export const soulShapeKey = (name: string, seed = 0, weave?: number): string => `${seed}:${weave ?? ""}:${name}`;

/**
 * The body of light a name makes, as x, y, z triples around the origin, about
 * one unit wide on each side. Each letter is one wave, its place in the name
 * turns it: the same name always gives the same body. Shared: do not write to it.
 */
export function soulShape(name: string, seed = 0, weave?: number): Float32Array {
  const key = soulShapeKey(name, seed, weave);
  const found = kept.get(key);
  if (found) {
    kept.delete(key);
    kept.set(key, found);
    return found;
  }
  const made = build(name, seed, weave);
  kept.set(key, made);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return made;
}

/** The name that makes an agent's body. Two agents called the same differ by where they run. */
export function soulNameOf(
  agent: { id: string; name: string; runtime_id?: string | null },
  agents: readonly { id: string; name: string }[],
  runtimes: readonly { id: string; name: string }[],
): string {
  const same = (name: string) => name.trim().toLowerCase() === agent.name.trim().toLowerCase();
  if (!agents.some((other) => other.id !== agent.id && same(other.name))) return agent.name;
  const place = runtimes.find((runtime) => runtime.id === agent.runtime_id)?.name;
  return `${agent.name} ${place ?? agent.id}`;
}
