/**
 * The collaboration map's arithmetic (T-251): the span a period names, where each one sits on the ring, how thick
 * each line is, and one actor's dealings, all from what `GET /api/collab` returned.
 */

import { COLLAB_KINDS, type CollabActorDto, type CollabEdgeDto, type CollabKind } from "@pier/shared/protocol";

import { startOfDay } from "../time.ts";

export const COLLAB_PERIODS = ["today", "7d", "30d"] as const;
export type CollabPeriod = (typeof COLLAB_PERIODS)[number];
export const DEFAULT_COLLAB_PERIOD: CollabPeriod = "7d";

export const PERIOD_LABEL: Record<CollabPeriod, string> = { today: "Today", "7d": "7 days", "30d": "30 days" };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a period starts, from `now`. */
export function sinceOf(period: CollabPeriod, now: Date, timeZone: string): Date {
  switch (period) {
    case "today":
      return startOfDay(now, timeZone);
    case "7d":
      return new Date(now.getTime() - 7 * DAY_MS);
    case "30d":
      return new Date(now.getTime() - 30 * DAY_MS);
  }
}

export const totalOf = (edge: Pick<CollabEdgeDto, CollabKind>): number => edge.mention + edge.dm + edge.task + edge.ask;

/** How many times each one was reached: how busy others kept them. */
export function receivedBy(edges: readonly CollabEdgeDto[]): Map<string, number> {
  const received = new Map<string, number>();
  for (const edge of edges) received.set(edge.to, (received.get(edge.to) ?? 0) + totalOf(edge));
  return received;
}

export interface NodeAt {
  readonly actor: CollabActorDto;
  readonly received: number;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface EdgePath {
  readonly edge: CollabEdgeDto;
  readonly total: number;
  /** An SVG path from the edge of one circle to the edge of the other, bowed to its right so both directions show. */
  readonly d: string;
  /** Its arrowhead: the points of a triangle. */
  readonly head: string;
  readonly width: number;
  /** Short lines show the count in the caption only, leaving the arrowhead clear. */
  readonly fitsCount: boolean;
  readonly labelX: number;
  readonly labelY: number;
}

export const MAP_SIZE = 480;
const RING = 180;
const MIN_R = 15;
const MAX_R = 27;
const MIN_WIDTH = 1;
const MAX_WIDTH = 7;

/**
 * The people at the top, then the rest clockwise by how often they were reached, the busiest first. A circle's
 * area grows with how often it was reached; a line's width with how often its one reached the other.
 */
export function layout(actors: readonly CollabActorDto[], edges: readonly CollabEdgeDto[]): { nodes: NodeAt[]; paths: EdgePath[] } {
  const received = receivedBy(edges);
  const ordered = actors.toSorted(
    (a, b) =>
      Number(b.kind === "human") - Number(a.kind === "human") ||
      (received.get(b.handle) ?? 0) - (received.get(a.handle) ?? 0) ||
      a.handle.localeCompare(b.handle),
  );
  const most = Math.max(1, ...received.values());
  const center = MAP_SIZE / 2;
  // Leave space for the arrow between adjacent nodes, even on a busy ring.
  const spacing = 2 * RING * Math.sin(Math.PI / Math.max(2, ordered.length));
  const radius = Math.min(MAX_R, spacing * 0.34);
  const nodes = ordered.map((actor, index): NodeAt => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / Math.max(1, ordered.length);
    const count = received.get(actor.handle) ?? 0;
    return {
      actor,
      received: count,
      x: center + RING * Math.cos(angle),
      y: center + RING * Math.sin(angle),
      r: radius * (MIN_R + (MAX_R - MIN_R) * Math.sqrt(count / most)) / MAX_R,
    };
  });
  const at = new Map(nodes.map((node) => [node.actor.handle, node]));
  const busiest = edges.reduce((max, edge) => Math.max(max, totalOf(edge)), 1);
  const paths = edges.flatMap((edge): EdgePath[] => {
    const from = at.get(edge.from);
    const to = at.get(edge.to);
    if (from === undefined || to === undefined) return [];
    const total = totalOf(edge);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / length, dy / length];
    // Bow to the right of the direction of travel, so that A→B and B→A are two lines.
    const bow = Math.min(65, length / 3);
    const cx = (from.x + to.x) / 2 - uy * bow;
    const cy = (from.y + to.y) / 2 + ux * bow;
    const leave = unit(cx - from.x, cy - from.y);
    const arrive = unit(to.x - cx, to.y - cy);
    const width = Math.min(length / 10, MIN_WIDTH + (MAX_WIDTH - MIN_WIDTH) * (total / busiest));
    const sx = from.x + leave[0] * (from.r + 2);
    const sy = from.y + leave[1] * (from.r + 2);
    // The arrowhead's tip touches the circle; the line stops at its base. It grows with the line.
    const tipX = to.x - arrive[0] * (to.r + 2);
    const tipY = to.y - arrive[1] * (to.r + 2);
    const headLength = Math.min(length * 0.18, 7 + width * 1.25);
    const headHalf = 3.5 + width * 0.8;
    const ex = tipX - arrive[0] * headLength;
    const ey = tipY - arrive[1] * headLength;
    const corners = [
      [tipX, tipY],
      [ex - arrive[1] * headHalf, ey + arrive[0] * headHalf],
      [ex + arrive[1] * headHalf, ey - arrive[0] * headHalf],
    ];
    return [
      {
        edge,
        total,
        d: `M ${round(sx)} ${round(sy)} Q ${round(cx)} ${round(cy)} ${round(ex)} ${round(ey)}`,
        head: corners.map(([x, y]) => `${round(x ?? 0)},${round(y ?? 0)}`).join(" "),
        width: round(width),
        fitsCount: Math.hypot(sx - ex, sy - ey) > 64,
        labelX: round(0.25 * sx + 0.5 * cx + 0.25 * ex),
        labelY: round(0.25 * sy + 0.5 * cy + 0.25 * ey),
      },
    ];
  });
  // The same order as the list lets the map paint the busiest lines last.
  return { nodes, paths: paths.toSorted((a, b) => b.total - a.total) };
}

function unit(x: number, y: number): [number, number] {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}

const round = (value: number): number => Math.round(value * 10) / 10;

/** "12 @ · 3 DM · 2 Tasks · 4 asks", leaving out what is none. */
export function describeCounts(counts: Pick<CollabEdgeDto, CollabKind>): string {
  const said = [
    counts.mention > 0 ? `${counts.mention} @` : null,
    counts.dm > 0 ? `${counts.dm} DM` : null,
    counts.task > 0 ? `${counts.task} ${counts.task === 1 ? "Task" : "Tasks"}` : null,
    counts.ask > 0 ? `${counts.ask} ${counts.ask === 1 ? "ask" : "asks"}` : null,
  ].filter((part) => part !== null);
  return said.length === 0 ? "nothing" : said.join(" · ");
}

export interface Partner {
  readonly handle: string;
  readonly total: number;
}

export interface Dealings {
  readonly out: Pick<CollabEdgeDto, CollabKind>;
  readonly in: Pick<CollabEdgeDto, CollabKind>;
  /** Whom they reached, the most first. */
  readonly reached: Partner[];
  /** Who reached them, the most first. */
  readonly reachedBy: Partner[];
  /** How long their asks waited for others. */
  readonly waitedOnOthers: number;
  /** How long others' asks waited for them, and how many still wait. */
  readonly othersWaited: number;
  readonly stillWaiting: number;
}

const zero = (): { -readonly [K in CollabKind]: number } => ({ mention: 0, dm: 0, task: 0, ask: 0 });

/** One actor's dealings, from the edges at either end of which they are. */
export function dealingsOf(handle: string, edges: readonly CollabEdgeDto[]): Dealings {
  const out = zero();
  const into = zero();
  const reached: Partner[] = [];
  const reachedBy: Partner[] = [];
  let waitedOnOthers = 0;
  let othersWaited = 0;
  let stillWaiting = 0;
  for (const edge of edges) {
    if (edge.from === handle) {
      for (const kind of COLLAB_KINDS) out[kind] += edge[kind];
      reached.push({ handle: edge.to, total: totalOf(edge) });
      waitedOnOthers += edge.ask_waited_ms;
    }
    if (edge.to === handle) {
      for (const kind of COLLAB_KINDS) into[kind] += edge[kind];
      reachedBy.push({ handle: edge.from, total: totalOf(edge) });
      othersWaited += edge.ask_waited_ms;
      stillWaiting += edge.ask_open;
    }
  }
  const byTotal = (a: Partner, b: Partner): number => b.total - a.total || a.handle.localeCompare(b.handle);
  return {
    out,
    in: into,
    reached: reached.toSorted(byTotal),
    reachedBy: reachedBy.toSorted(byTotal),
    waitedOnOthers,
    othersWaited,
    stillWaiting,
  };
}

/** Each interaction has one recipient and one kind. A message can reach several recipients. */
export function interactionCounts(edges: readonly CollabEdgeDto[]): Pick<CollabEdgeDto, CollabKind> {
  const counts = zero();
  for (const edge of edges) {
    for (const kind of COLLAB_KINDS) counts[kind] += edge[kind];
  }
  return counts;
}

interface RingLabel {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly width: number;
}

export const MAP_WIDTH = 648;
/** The names' size in the SVG's units where the map is drawn at full size or larger. */
export const LABEL_SIZE = 18;
/** The smallest the names may look on screen, in CSS pixels: a phone draws the map at about half size (T-405). */
const LABEL_MIN_PX = 12;
/** The tallest the drawing is in the SVG's units: the map and the room above and below it (`viewBox` in CollabMap). */
export const MAP_HEIGHT = MAP_SIZE + 24;

/**
 * The names' size in the SVG's units for a map drawn in a box of this many CSS pixels: as the map shrinks to fit, the
 * names grow in its units so they stay readable, and fewer characters fit before one is cut short.
 */
export function labelSize(width: number, height: number): number {
  const scale = Math.min(width / MAP_WIDTH, height / MAP_HEIGHT);
  if (!(scale > 0)) return LABEL_SIZE;
  return Math.min(2 * LABEL_SIZE, Math.max(LABEL_SIZE, LABEL_MIN_PX / scale));
}

/**
 * Reserve the space for each label, `size` units tall, in the SVG's coordinate system. Handles use a monospace face.
 * When space runs out, prioritize the focused endpoints, then the busiest recipients. Every name
 * stays available from the picker and the list regardless of which labels fit.
 */
export function ringLabels(nodes: readonly NodeAt[], priority: readonly string[], size: number = LABEL_SIZE): Map<string, RingLabel> {
  const labels = new Map<string, RingLabel>();
  const center = MAP_SIZE / 2;
  const half = MAP_WIDTH / 2 - 6;
  const byPriority = nodes.toSorted((a, b) => Number(priority.includes(b.actor.handle)) - Number(priority.includes(a.actor.handle)));
  for (const { actor, x, y, r } of byPriority) {
    const dx = (x - center) / RING;
    const dy = (y - center) / RING;
    const side = Math.abs(dx) < 0.075 ? 0 : Math.sign(dx);
    const edge = x + side * (r + 7 + (Math.abs(dx) < 0.35 ? 28 : 0));
    const charWidth = size * 0.61;
    const maxChars = Math.floor((half - Math.abs(edge - center)) / charWidth);
    const name = `@${actor.handle}`;
    const text = name.length <= maxChars ? name : `${name.slice(0, maxChars - 1)}…`;
    const width = text.length * charWidth;
    const lx = edge + side * width / 2;
    // Above or below a node at the top or bottom, its name keeps 21 units clear of the circle, and stays inside the
    // drawing (-12 to MAP_SIZE + 12, the viewBox) however large it is drawn.
    const ly = Math.min(MAP_SIZE + 12 - size / 2, Math.max(-12 + size / 2, y + dy * (r + (side === 0 ? 21 + size / 2 : 17))));
    const overlaps = [...labels.values()].some((other) =>
      Math.abs(ly - other.y) < size + 4 && Math.abs(lx - other.x) < (width + other.width) / 2 + 4,
    );
    if (!overlaps) labels.set(actor.handle, { x: lx, y: ly, text, width });
  }
  return labels;
}

/** Subdue the long tail on dense maps. Keep every line available for inspection. */
export function lineOpacity(total: number, busiest: number, lines: number): number {
  const density = Math.min(1, 80 / lines);
  return 0.12 * density + 0.84 * Math.sqrt(density) * (total / busiest) ** (1.25 - density * 0.65);
}
