/**
 * Where everything sits on the factory map, as pure geometry.
 *
 * It reads like text: steps go left to right and wrap to the next row, a zone
 * wraps inside itself, and only the height grows. Lines only ever run in the
 * channels between rows, the gaps between columns and the two side margins, so
 * they never cross a step: routing is a choice among those places, then lanes
 * are spread so that two lines never sit on top of each other.
 */

export type LayoutEdgeKind = "next" | "back" | "skip" | "route";

export interface LayoutEdge {
  from: string;
  to: string;
  kind: LayoutEdgeKind;
  label?: string;
}

export interface LayoutZone {
  key: string;
  name: string;
}

export interface LayoutStep {
  key: string;
  zoneKey?: string;
}

export interface LayoutInput {
  width: number;
  /** The path, in order. Fixed statuses are not part of it. */
  steps: LayoutStep[];
  zones: LayoutZone[];
  edges: LayoutEdge[];
  /** Step before whose block the band of lanes goes. */
  bandBefore?: string | null;
  /** Key of the finished block that closes the path, when there is one. */
  end?: string | null;
  /** Folded blocks the person opened. */
  expanded?: ReadonlySet<string>;
  /** Editing: keeps room for the buttons between steps. */
  editing?: boolean;
  /** Short cards in the same places: following one task needs a name and a line, not its numbers. */
  short?: boolean;
  /** Draw zone labels on a vertical left rail instead of horizontal headers above each zone. */
  railLabels?: boolean;
  /** Cards of one size on evenly spaced rows, each zone centred on its own. */
  plain?: boolean;
}

export type Density = "full" | "compact" | "folded";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutNode extends Rect {
  id: string;
  kind: "step" | "fold" | "end" | "band";
  /** The step it draws; the finished status for `end`. */
  key: string;
  zoneKey?: string;
  /** Steps behind a folded block. */
  stepKeys: string[];
  row: number;
  col: number;
}

export interface LayoutZoneBox extends Rect {
  id: string;
  key: string;
  /** Free room in the header, left and right of the lines that pass through it. */
  title: Rect;
  note: Rect | null;
  /** Folded mode: the person can close it again. */
  foldable: boolean;
}

export type Point = [number, number];

export interface LayoutLabel extends Rect {
  text: string;
}

export interface LayoutRoute {
  id: string;
  from: string;
  to: string;
  kind: LayoutEdgeKind;
  points: Point[];
  label: LayoutLabel | null;
  /** The zone this line stays inside, for the color behind its label. */
  zoneId: string | null;
}

export interface LayoutInsert {
  x: number;
  y: number;
  /** Position in the steps where a new one would go. */
  index: number;
  zoneKey?: string;
}

export interface Layout {
  width: number;
  height: number;
  density: Density;
  columns: number;
  nodes: LayoutNode[];
  zones: LayoutZoneBox[];
  routes: LayoutRoute[];
  inserts: LayoutInsert[];
}

export const MIN_STEP_WIDTH = 168;
export const FULL_LIMIT = 16;
export const COMPACT_LIMIT = 30;

const HEIGHT: Record<Density, number> = { full: 86, compact: 56, folded: 56 };
const BAND_HEIGHT = 56;
const LANE = 9;
const LABEL_LANE = 18;
const LABEL_HEIGHT = 16;
const ZONE_HEADER = 40;
const ZONE_BOTTOM = 14;
const ROW_GAP = 30;
/** The plain map: its card, the space around it, and the strip kept on the left for the zones' names. */
const PLAIN = { width: 194, height: 84, gap: 30, rows: 40, rail: 40, side: 24 };
/** Lines that share the space between two rows stand this far apart; the road itself keeps its middle. */
const plainLane = (lane: number) => Math.max(-14, Math.min(14, (lane % 2 ? 1 : -1) * Math.ceil(lane / 2) * 4));

/** A generous guess of how wide a short bold line is: wide scripts take a full square. */
export const textWidth = (text: string) => Array.from(text).reduce((sum, c) => sum + (c.codePointAt(0)! > 0x2e7f ? 14 : 8), 4);

export function densityOf(steps: number): Density {
  if (steps <= FULL_LIMIT) return "full";
  return steps <= COMPACT_LIMIT ? "compact" : "folded";
}

interface Cell {
  id: string;
  kind: LayoutNode["kind"];
  key: string;
  zoneKey?: string;
  stepKeys: string[];
}

interface Block {
  id: string;
  zoneKey?: string;
  cells: Cell[];
  band?: boolean;
  foldable?: boolean;
}

interface Row {
  cells: Cell[];
  /** Zone boxes that live on this row, by column span. */
  spans: { blockId: string; zoneKey: string; from: number; to: number; starts: boolean; ends: boolean; foldable: boolean }[];
  band: boolean;
}

/** Groups the path into blocks: a zone, a loose run of steps, the band of lanes. */
function toBlocks(input: LayoutInput, density: Density): Block[] {
  const known = new Set(input.zones.map((z) => z.key));
  const groups: { zoneKey?: string; steps: LayoutStep[]; splitsAt?: boolean }[] = [];
  for (const step of input.steps) {
    const zoneKey = step.zoneKey && known.has(step.zoneKey) ? step.zoneKey : undefined;
    const last = groups[groups.length - 1];
    // A loose run splits where the lanes start to differ, so the band can sit there.
    if (last && last.zoneKey === zoneKey && !(step.key === input.bandBefore && !zoneKey)) last.steps.push(step);
    else groups.push({ zoneKey, steps: [step] });
  }
  const blocks: Block[] = [];
  const seen = new Map<string, number>();
  for (const group of groups) {
    const base = group.zoneKey ?? "run";
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    const id = `${base}#${nth}`;
    if (input.bandBefore && group.steps.some((s) => s.key === input.bandBefore)) {
      blocks.push({ id: "band", band: true, cells: [{ id: "band", kind: "band", key: "band", stepKeys: [] }] });
    }
    const folds = density === "folded" && group.zoneKey !== undefined;
    if (folds && !input.expanded?.has(id)) {
      const cell: Cell = { id, kind: "fold", key: id, zoneKey: group.zoneKey, stepKeys: group.steps.map((s) => s.key) };
      blocks.push({ id, cells: [cell] });
    } else {
      blocks.push({
        id,
        zoneKey: group.zoneKey,
        foldable: folds,
        cells: group.steps.map((s) => ({ id: s.key, kind: "step", key: s.key, zoneKey: group.zoneKey, stepKeys: [s.key] })),
      });
    }
  }
  if (input.end) {
    const cell: Cell = { id: input.end, kind: "end", key: input.end, stepKeys: [] };
    blocks.push({ id: "end", cells: [cell] });
  }
  return blocks;
}

/** Fills rows like text. Loose cells flow together; zones keep their own rows, side by side when they fit (unless vertical rail labels give each zone its own row). */
function toRows(blocks: Block[], columns: number, separateZones = false): Row[] {
  const rows: Row[] = [];
  let open: Row | null = null;
  let openZoned = false;
  const newRow = (band = false): Row => {
    const row: Row = { cells: [], spans: [], band };
    rows.push(row);
    return row;
  };
  for (const block of blocks) {
    if (block.band) {
      newRow(true).cells.push(block.cells[0]!);
      open = null;
      continue;
    }
    if (!block.zoneKey) {
      for (const cell of block.cells) {
        if (!open || openZoned || open.cells.length >= columns) {
          open = newRow();
          openZoned = false;
        }
        open.cells.push(cell);
      }
      continue;
    }
    // A zone that fits after the previous zone on the same row shares it, unless each zone has its own vertical left rail.
    const fits = !separateZones && open && openZoned && open.cells.length + block.cells.length <= columns;
    let first = true;
    let at = 0;
    while (at < block.cells.length) {
      if (!(first && fits) && (first || !open || open.cells.length >= columns)) {
        open = newRow();
        openZoned = true;
      }
      const room = columns - open!.cells.length;
      const taken = block.cells.slice(at, at + room);
      const from = open!.cells.length;
      open!.cells.push(...taken);
      at += taken.length;
      open!.spans.push({
        blockId: block.id,
        zoneKey: block.zoneKey,
        from,
        to: from + taken.length - 1,
        starts: first,
        ends: at >= block.cells.length,
        foldable: !!block.foldable,
      });
      first = false;
    }
  }
  return rows;
}

interface Seg {
  net: string;
  from: number;
  to: number;
  labelled: boolean;
  route: number;
  /** The road from one step to the next, placed before the others. */
  road?: boolean;
}

/** Spreads the horizontal lines of one channel side; lines of one net share a lane. */
function assignLanes(segs: Seg[]): { lanes: Map<string, number>; count: number; spacing: number } {
  const nets = new Map<string, { from: number; to: number; labelled: boolean; road: boolean }>();
  for (const s of segs) {
    const lo = Math.min(s.from, s.to);
    const hi = Math.max(s.from, s.to);
    const net = nets.get(s.net);
    if (!net) nets.set(s.net, { from: lo, to: hi, labelled: s.labelled, road: !!s.road });
    else {
      net.from = Math.min(net.from, lo);
      net.to = Math.max(net.to, hi);
      net.labelled ||= s.labelled;
      net.road ||= !!s.road;
    }
  }
  const taken: [number, number][][] = [];
  const lanes = new Map<string, number>();
  // Short lines sit closest to their row, so longer ones pass around them.
  for (const [id, net] of [...nets].sort((a, b) => Number(b[1].road) - Number(a[1].road) || a[1].to - a[1].from - (b[1].to - b[1].from) || a[1].from - b[1].from)) {
    let lane = 0;
    while (taken[lane]?.some(([lo, hi]) => net.from < hi + 8 && net.to > lo - 8)) lane++;
    (taken[lane] ??= []).push([net.from, net.to]);
    lanes.set(id, lane);
  }
  return { lanes, count: taken.length, spacing: [...nets.values()].some((n) => n.labelled) ? LABEL_LANE : LANE };
}

/** Same spreading for the two side margins, over the rows each line spans. */
function assignTracks(spans: { net: string; lo: number; hi: number }[]): Map<string, { track: number; count: number }> {
  const nets = new Map<string, { lo: number; hi: number }>();
  for (const s of spans) {
    const net = nets.get(s.net);
    if (!net) nets.set(s.net, { lo: Math.min(s.lo, s.hi), hi: Math.max(s.lo, s.hi) });
    else {
      net.lo = Math.min(net.lo, s.lo, s.hi);
      net.hi = Math.max(net.hi, s.lo, s.hi);
    }
  }
  const taken: [number, number][][] = [];
  const picked = new Map<string, number>();
  for (const [id, net] of [...nets].sort((a, b) => a[1].hi - a[1].lo - (b[1].hi - b[1].lo) || a[1].lo - b[1].lo)) {
    let track = 0;
    while (taken[track]?.some(([lo, hi]) => net.lo <= hi && net.hi >= lo)) track++;
    (taken[track] ??= []).push([net.lo, net.hi]);
    picked.set(id, track);
  }
  return new Map([...picked].map(([id, track]) => [id, { track, count: taken.length }]));
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Text width at the 11px of a line label. Wide scripts take a full em. */
export function labelWidth(text: string): number {
  let width = 16;
  for (const char of text) width += /[⺀-鿿＀-￯가-힯]/.test(char) ? 11 : 6.2;
  return Math.ceil(width);
}

export function layoutFactory(input: LayoutInput): Layout {
  const width = Math.max(200, Math.floor(input.width));
  const density = densityOf(input.steps.length);
  const narrow = width < 480;
  const plain = !!input.plain;
  const zonePad = narrow || plain ? 8 : 16;
  const pad = plain ? PLAIN.side : narrow ? 28 : 40;
  const gap = plain ? PLAIN.gap : density === "full" || input.editing ? (narrow ? 28 : 44) : 32;
  const preferred = plain ? PLAIN.width : density === "full" ? 208 : 176;
  const hasZones = input.zones.length > 0 && input.steps.some((s) => s.zoneKey && input.zones.some((z) => z.key === s.zoneKey));
  const railMode = !!input.railLabels && hasZones;
  const zoneHeader = railMode ? 6 : ZONE_HEADER;
  const leftPad = plain ? (hasZones ? PLAIN.rail : 0) : railMode ? (narrow ? 44 : 56) : pad;
  // The plain map centres its rows in all the width; lines past the last card keep the side.
  const room = Math.max(120, width - leftPad - (plain ? 0 : pad));
  let columns = Math.max(1, Math.floor((room + gap) / (preferred + gap)));
  if (columns === 1 && !plain && room >= 2 * MIN_STEP_WIDTH + gap) columns = 2;
  const filled = Math.floor((room - (columns - 1) * gap) / columns);
  const cardWidth = plain ? Math.min(PLAIN.width, filled) : filled;
  const height = plain ? PLAIN.height : HEIGHT[input.short ? "compact" : density];
  const x0 = leftPad;
  const x1 = width - pad;
  const rowX0 = (row: Row) => {
    if (row.band) return x0;
    const count = row.cells.length;
    const rowWidth = count * cardWidth + Math.max(0, count - 1) * gap;
    return x0 + Math.round((room - rowWidth) / 2);
  };
  const xOf = (row: Row, col: number) => rowX0(row) + col * (cardWidth + gap);

  const blocks = toBlocks(input, density);
  const rows = toRows(blocks, columns, railMode);

  interface Placed extends LayoutNode {
    order: number;
    last: boolean;
  }
  const placed: Placed[] = [];
  let order = 0;
  rows.forEach((row, r) => {
    row.cells.forEach((cell, c) => {
      const band = cell.kind === "band";
      placed.push({
        ...cell,
        row: r,
        col: c,
        x: band ? x0 : xOf(row, c),
        y: 0,
        w: band ? x1 - x0 : cardWidth,
        h: band ? BAND_HEIGHT : height,
        order: order++,
        last: c === row.cells.length - 1,
      });
    });
  });
  const byId = new Map(placed.map((n) => [n.id, n]));
  const nodeOfStep = new Map<string, Placed>();
  for (const n of placed) {
    nodeOfStep.set(n.id, n);
    for (const key of n.stepKeys) nodeOfStep.set(key, n);
  }
  const band = byId.get("band");

  // The block a node belongs to, so a wrap inside a zone stays inside it.
  const blockOf = new Map<string, string>();
  for (const block of blocks) for (const cell of block.cells) blockOf.set(cell.id, block.id);

  // ---- which places each line takes ----
  type Y = { kind: "mid" | "top" | "bottom"; node: string } | { kind: "over" | "under"; row: number; net: string };
  type X = number | { margin: "left" | "right"; net: string };
  interface Plan {
    edge: LayoutEdge;
    from: Placed;
    to: Placed;
    net: string;
    pts: [X, Y][];
  }
  const plans: Plan[] = [];
  const seen = new Set<string>();
  const cx = (n: Rect) => n.x + n.w / 2;
  const at = (n: Placed, share: number) => (n.kind === "band" ? cx(n) : Math.round(cx(n) + n.w * share));
  const margins: Record<"left" | "right", { net: string; lo: number; hi: number }[]> = { left: [], right: [] };

  const edges: LayoutEdge[] = [];
  for (const edge of input.edges) {
    // The band stands between the step before the split and the first step of it.
    const to = nodeOfStep.get(edge.to);
    const from = nodeOfStep.get(edge.from);
    if (!from || !to) continue;
    if (band && from.order < band.order && to.order > band.order && edge.kind === "next" && to.order === band.order + 1) {
      edges.push({ from: edge.from, to: "band", kind: "next" }, { from: "band", to: edge.to, kind: "next", label: edge.label });
    } else edges.push(edge);
  }

  for (const edge of edges) {
    const a = nodeOfStep.get(edge.from);
    const b = nodeOfStep.get(edge.to);
    if (!a || !b || a === b) continue;
    const pair = `${a.id}>${b.id}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const backwards = b.order < a.order;
    const net = backwards ? `back:${b.id}` : pair;
    const pts: [X, Y][] = [];
    const mid = (n: Placed): Y => ({ kind: "mid", node: n.id });
    const top = (n: Placed): Y => ({ kind: "top", node: n.id });
    const bottom = (n: Placed): Y => ({ kind: "bottom", node: n.id });
    const over = (row: number): Y => ({ kind: "over", row, net });
    const under = (row: number): Y => ({ kind: "under", row, net });
    if (backwards) {
      const sx = at(a, 0.12);
      const tx = at(b, -0.12);
      if (a.row === b.row) pts.push([sx, bottom(a)], [sx, under(a.row)], [tx, under(a.row)], [tx, bottom(b)]);
      else {
        const margin: X = { margin: "left", net };
        margins.left.push({ net, lo: b.row, hi: a.row });
        pts.push([sx, bottom(a)], [sx, under(a.row)], [margin, under(a.row)]);
        if (b.col === 0) pts.push([margin, mid(b)], [b.x, mid(b)]);
        else pts.push([margin, under(b.row)], [tx, under(b.row)], [tx, bottom(b)]);
      }
    } else if (a.row === b.row) {
      if (b.col === a.col + 1) pts.push([a.x + a.w, mid(a)], [b.x, mid(b)]);
      else {
        const sx = at(a, 0.2);
        const tx = at(b, -0.2);
        pts.push([sx, top(a)], [sx, over(a.row)], [tx, over(a.row)], [tx, top(b)]);
      }
    } else if (b.row === a.row + 1) {
      if (a.kind === "band") pts.push([cx(b), bottom(a)], [cx(b), top(b)]);
      else if (b.kind === "band") pts.push([cx(a), bottom(a)], [cx(a), top(b)]);
      else if (Math.abs(cx(a) - cx(b)) < 1) pts.push([cx(a), bottom(a)], [cx(b), top(b)]);
      else if (plain && a.last) pts.push([cx(a), bottom(a)], [cx(a), over(b.row)], [cx(b), over(b.row)], [cx(b), top(b)]);
      else if (a.col === columns - 1 && columns > 1) {
        // Off the end of a full row: around by the side, like the eye does.
        const inside = blockOf.get(a.id) === blockOf.get(b.id);
        const side: X = inside ? a.x + a.w + 9 : { margin: "right", net };
        if (!inside) margins.right.push({ net, lo: a.row, hi: b.row });
        pts.push([a.x + a.w, mid(a)], [side, mid(a)], [side, over(b.row)], [cx(b), over(b.row)], [cx(b), top(b)]);
      } else {
        const sx = at(a, -0.3);
        pts.push([sx, bottom(a)], [sx, over(b.row)], [cx(b), over(b.row)], [cx(b), top(b)]);
      }
    } else {
      const margin: X = { margin: "right", net };
      margins.right.push({ net, lo: a.row, hi: b.row });
      const tx = b.kind === "band" ? cx(b) : at(b, 0.2);
      if (a.last) pts.push([a.x + a.w, mid(a)], [margin, mid(a)]);
      else {
        const sx = at(a, -0.3);
        pts.push([sx, bottom(a)], [sx, under(a.row)], [margin, under(a.row)]);
      }
      pts.push([margin, over(b.row)], [tx, over(b.row)], [tx, top(b)]);
    }
    plans.push({ edge, from: a, to: b, net, pts });
  }

  // ---- side margins, then lanes in the channels ----
  const tracks = { left: assignTracks(margins.left), right: assignTracks(margins.right) };
  const marginRoom = Math.max(8, pad - zonePad - 6);
  const marginX = (side: "left" | "right", net: string) => {
    const t = tracks[side].get(net) ?? { track: 0, count: 1 };
    const spacing = Math.min(7, marginRoom / Math.max(1, t.count - 1));
    const centre = side === "left" && railMode ? leftPad - 8 : (pad - zonePad) / 2;
    const offset = (t.track - (t.count - 1) / 2) * spacing;
    return Math.round(side === "left" ? centre - offset : width - centre + offset);
  };
  const xVal = (x: X) => (typeof x === "number" ? x : marginX(x.margin, x.net));

  const channel: { over: Seg[]; under: Seg[] }[] = rows.map(() => ({ over: [], under: [] }));
  plans.forEach((plan, index) => {
    for (let i = 0; i + 1 < plan.pts.length; i++) {
      const [ax, ay] = plan.pts[i]!;
      const [bx, by] = plan.pts[i + 1]!;
      if ((ay.kind === "over" || ay.kind === "under") && by.kind === ay.kind && by.row === ay.row) {
        channel[ay.row]![ay.kind].push({ net: plan.net, from: xVal(ax), to: xVal(bx), labelled: !!plan.edge.label, route: index, road: plain && plan.to.order === plan.from.order + 1 });
      }
    }
  });
  const lanes = channel.map((c) => ({ over: assignLanes(c.over), under: assignLanes(c.under) }));

  // ---- heights ----
  const rowTop: number[] = [];
  const headerTop: (number | null)[] = [];
  let y = 14;
  rows.forEach((row, r) => {
    const starts = row.spans.some((s) => s.starts);
    const previous = rows[r - 1];
    if (previous) {
      const under = lanes[r - 1]!.under;
      y += under.count ? under.count * under.spacing + 8 : 0;
      if (previous.spans.some((s) => s.ends)) y += ZONE_BOTTOM;
      y += starts ? 10 : ROW_GAP - 14;
    }
    if (plain) y = r * (height + PLAIN.rows);
    headerTop[r] = starts ? y : null;
    if (plain) {
      rowTop[r] = y;
      y += height;
      return;
    }
    if (starts) y += zoneHeader;
    else y += 6;
    const over = lanes[r]!.over;
    y += over.count ? over.count * over.spacing + 8 : previous ? 8 : 0;
    rowTop[r] = y;
    y += row.band ? BAND_HEIGHT : height;
  });
  const lastRow = rows.length - 1;
  const lastUnder = lanes[lastRow]?.under;
  if (lastUnder?.count && !plain) y += lastUnder.count * lastUnder.spacing + 8;
  if (!plain && rows[lastRow]?.spans.some((s) => s.ends)) y += ZONE_BOTTOM;
  const totalHeight = y + (plain ? PLAIN.rows : 24);
  for (const n of placed) n.y = rowTop[n.row]!;

  const yVal = (v: Y): number => {
    if ("row" in v) {
      const set = lanes[v.row]![v.kind];
      if (plain) {
        const middle = v.kind === "over" ? rowTop[v.row]! - PLAIN.rows / 2 : rowTop[v.row]! + height + PLAIN.rows / 2;
        return middle + plainLane(set.lanes.get(v.net) ?? 0);
      }
      const at = (set.lanes.get(v.net) ?? 0) * set.spacing;
      if (v.kind === "over") return rowTop[v.row]! - 10 - at;
      return rowTop[v.row]! + (rows[v.row]!.band ? BAND_HEIGHT : height) + 10 + at;
    }
    const n = byId.get(v.node)!;
    return v.kind === "top" ? n.y : v.kind === "bottom" ? n.y + n.h : Math.round(n.y + n.h / 2);
  };

  const routes: (LayoutRoute & { net: string })[] = plans.map((plan) => {
    const points: Point[] = [];
    for (const [px, py] of plan.pts) {
      const point: Point = [Math.round(xVal(px)), Math.round(yVal(py))];
      const last = points[points.length - 1];
      if (!last || last[0] !== point[0] || last[1] !== point[1]) points.push(point);
    }
    // The arrow stops just short of the card it points at.
    const [end, before] = [points.at(-1), points.at(-2)];
    if (plain && end && before) points[points.length - 1] = [end[0] - 4 * Math.sign(end[0] - before[0]), end[1] - 4 * Math.sign(end[1] - before[1])];
    const inside = blockOf.get(plan.from.id) === blockOf.get(plan.to.id) && plan.from.row === plan.to.row;
    return {
      id: `${plan.edge.kind}:${plan.from.id}>${plan.to.id}`,
      from: plan.from.id,
      to: plan.to.id,
      kind: plan.edge.kind,
      points,
      label: null,
      zoneId: inside && plan.from.zoneKey ? (blockOf.get(plan.from.id) ?? null) : null,
      net: plan.net,
      text: plan.edge.label,
    } as LayoutRoute & { net: string; text?: string };
  });

  // ---- zone boxes, with their headers kept clear of the lines ----
  const boxes = new Map<string, LayoutZoneBox & { row: number }>();
  rows.forEach((row, r) => {
    for (const span of row.spans) {
      const left = xOf(row, span.from) - zonePad;
      const right = xOf(row, span.to) + cardWidth + zonePad;
      const top = headerTop[r] ?? rowTop[r]! - 6;
      const under = lanes[r]!.under;
      const bottom = plain ? rowTop[r]! + height : rowTop[r]! + height + (under.count ? under.count * under.spacing + 8 : 0) + ZONE_BOTTOM;
      const box = boxes.get(span.blockId);
      if (!box) {
        boxes.set(span.blockId, {
          id: span.blockId,
          key: span.zoneKey,
          x: left,
          y: top,
          w: right - left,
          h: bottom - top,
          title: { x: left + zonePad, y: top + 10, w: right - left - 2 * zonePad, h: 20 },
          note: null,
          foldable: span.foldable,
          row: r,
        });
      } else {
        const x = Math.min(box.x, left);
        box.w = Math.max(box.x + box.w, right) - x;
        box.x = x;
        box.h = bottom - box.y;
      }
    }
  });
  const zones: LayoutZoneBox[] = [...boxes.values()].map(({ row: _row, ...box }) => {
    const top = box.y + 10;
    const crossings: number[] = [];
    for (const route of routes) {
      for (let i = 0; i + 1 < route.points.length; i++) {
        const [ax, ay] = route.points[i]!;
        const [bx, by] = route.points[i + 1]!;
        if (ax !== bx) continue;
        if (ax > box.x && ax < box.x + box.w && Math.min(ay, by) < top + 20 && Math.max(ay, by) > top) crossings.push(ax);
      }
    }
    crossings.sort((a, b) => a - b);
    const free: [number, number][] = [];
    let start = box.x + zonePad;
    for (const x of crossings) {
      if (x - 10 > start) free.push([start, x - 10]);
      start = Math.max(start, x + 12);
    }
    if (box.x + box.w - zonePad > start) free.push([start, box.x + box.w - zonePad]);
    // The name goes where it fits whole, and the note right after it when there is room.
    const need = textWidth(input.zones.find((z) => z.key === box.key)?.name ?? "");
    const widest = () => [...free].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
    const titleGap = free.find(([a, b]) => b - a >= need) ?? widest() ?? [box.x + zonePad, box.x + box.w - zonePad];
    const titleWidth = Math.min(need, titleGap[1] - titleGap[0]);
    const after = titleGap[0] + titleWidth + 12;
    const noteGap: [number, number] | undefined = titleGap[1] - after >= 80 ? [after, titleGap[1]] : free.find(([a, b]) => a > titleGap[1] && b - a >= 80);
    return {
      ...box,
      title: { x: titleGap[0], y: top, w: titleWidth, h: 20 },
      // Two lines high around the title's middle, so a narrow zone can wrap it.
      note: noteGap ? { x: noteGap[0], y: top - 6, w: noteGap[1] - noteGap[0], h: 32 } : null,
    };
  });

  // ---- labels on the longest level stretch, never on a step or another label ----
  const taken: Rect[] = [...placed, ...zones.map((z) => z.title)];
  const said = new Set<string>();
  for (const route of routes as (LayoutRoute & { net: string; text?: string })[]) {
    const text = route.text;
    delete route.text;
    if (plain || !text || said.has(`${route.net}:${text}`)) continue;
    const level: [number, number, number][] = [];
    for (let i = 0; i + 1 < route.points.length; i++) {
      const [ax, ay] = route.points[i]!;
      const [bx, by] = route.points[i + 1]!;
      if (ay === by) level.push([Math.min(ax, bx), Math.max(ax, bx), ay]);
    }
    level.sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
    search: for (const [lo, hi, ly] of level) {
      const w = Math.min(labelWidth(text), Math.floor(hi - lo - 8), 240);
      if (w < 44) continue;
      for (const share of [0.5, 0.3, 0.7, 0.15, 0.85]) {
        const x = Math.round(Math.min(hi - w - 4, Math.max(lo + 4, lo + (hi - lo) * share - w / 2)));
        const rect = { x, y: ly - LABEL_HEIGHT / 2, w, h: LABEL_HEIGHT };
        if (taken.some((t) => overlaps(t, rect))) continue;
        route.label = { ...rect, text };
        taken.push(rect);
        said.add(`${route.net}:${text}`);
        break search;
      }
    }
  }

  // ---- where a new step can be slipped in ----
  const inserts: LayoutInsert[] = [];
  if (input.editing) {
    input.steps.forEach((step, index) => {
      const node = nodeOfStep.get(step.key);
      if (!node || node.kind !== "step" || index === 0) return;
      const before = nodeOfStep.get(input.steps[index - 1]!.key);
      const beside = before && before.row === node.row;
      inserts.push({
        x: beside ? Math.round((before.x + before.w + node.x) / 2) : node.x - Math.min(12, gap / 2),
        y: beside ? Math.round(node.y + node.h / 2) : node.y + 12,
        index,
        zoneKey: node.zoneKey,
      });
    });
    const last = input.steps[input.steps.length - 1];
    const node = last && nodeOfStep.get(last.key);
    if (node) inserts.push({ x: Math.min(width - 14, node.x + node.w + gap / 2), y: Math.round(node.y + node.h - 14), index: input.steps.length, zoneKey: node.zoneKey });
  }

  return {
    width,
    height: totalHeight,
    density,
    columns,
    nodes: placed.map(({ order: _order, last: _last, ...n }) => n),
    zones,
    routes: routes.map(({ net: _net, ...route }) => route),
    inserts,
  };
}
