/**
 * The Links view drawn as a layered graph (T-591): what the center came from in rows above it, what it led to in
 * rows below it, one row per Task hop, so the direction of the work reads top to bottom. Within a row, nodes are
 * ordered next to what they connect to (a few barycenter sweeps), which keeps most lines from crossing.
 */

import { NAMED_LINK_RELATIONS, type LinkNodeDto, type LinkRelation, type LinksResponse } from "@pier/shared/protocol";

export interface LayoutSize {
  readonly nodeWidth: number;
  readonly nodeHeight: number;
  /** Between two nodes of a row. */
  readonly gapX: number;
  /** Between two rows, where the lines run. */
  readonly gapY: number;
}

export interface PlacedNode {
  readonly node: LinkNodeDto;
  /** Top left corner. */
  readonly x: number;
  readonly y: number;
  /** Negative above the center, 0 for it, positive below. */
  readonly row: number;
}

export interface PlacedEdge {
  readonly from: string;
  readonly to: string;
  readonly relations: readonly LinkRelation[];
  /** Only names link the two: drawn dashed. */
  readonly named: boolean;
  /** SVG path data from one node to the other. */
  readonly path: string;
}

export interface LinkLayout {
  readonly nodes: readonly PlacedNode[];
  readonly edges: readonly PlacedEdge[];
  readonly width: number;
  readonly height: number;
}

const SWEEPS = 4;

const rowOf = (node: LinkNodeDto): number => (node.side === "up" ? -node.depth : node.side === "down" ? node.depth : 0);

const onlyNamed = (relations: readonly LinkRelation[]): boolean => relations.length > 0 && relations.every((relation) => NAMED_LINK_RELATIONS.includes(relation));

/** Orders `row` by the mean position of each node's neighbours in `fixed`; a node with none keeps its place. */
function sweep(row: readonly LinkNodeDto[], fixed: ReadonlyMap<string, number>, neighbours: ReadonlyMap<string, readonly string[]>): LinkNodeDto[] {
  const keyed = row.map((node, index) => {
    const placed = (neighbours.get(node.id) ?? []).flatMap((id) => {
      const at = fixed.get(id);
      return at === undefined ? [] : [at];
    });
    return { node, index, key: placed.length === 0 ? index : placed.reduce((sum, at) => sum + at, 0) / placed.length };
  });
  return keyed.toSorted((a, b) => a.key - b.key || a.index - b.index).map(({ node }) => node);
}

export function layoutLinks(links: LinksResponse, size: LayoutSize): LinkLayout {
  const { nodeWidth, nodeHeight, gapX, gapY } = size;
  const known = new Set(links.nodes.map((node) => node.id));
  const neighbours = new Map<string, string[]>();
  for (const edge of links.edges) {
    if (!known.has(edge.from) || !known.has(edge.to)) continue;
    neighbours.set(edge.from, [...(neighbours.get(edge.from) ?? []), edge.to]);
    neighbours.set(edge.to, [...(neighbours.get(edge.to) ?? []), edge.from]);
  }

  const byRow = new Map<number, LinkNodeDto[]>();
  for (const node of links.nodes) byRow.set(rowOf(node), [...(byRow.get(rowOf(node)) ?? []), node]);
  const rows = [...byRow.keys()].toSorted((a, b) => a - b);
  // Rows are ordered outwards from the center: each by the one nearer the center, then back the other way.
  const outwards = [...rows.filter((row) => row > 0), ...rows.filter((row) => row < 0).toReversed()];
  const positions = (): Map<string, number> => {
    const at = new Map<string, number>();
    for (const row of rows) (byRow.get(row) ?? []).forEach((node, index) => at.set(node.id, index - ((byRow.get(row)?.length ?? 1) - 1) / 2));
    return at;
  };
  for (let pass = 0; pass < SWEEPS; pass += 1) {
    const order = pass % 2 === 0 ? outwards : outwards.toReversed();
    for (const row of order) {
      const nearer = pass % 2 === 0 ? row - Math.sign(row) : row + Math.sign(row);
      const fixed = new Map([...positions()].filter(([id]) => (byRow.get(nearer) ?? []).some((node) => node.id === id)));
      if (fixed.size > 0) byRow.set(row, sweep(byRow.get(row) ?? [], fixed, neighbours));
    }
  }

  const widest = Math.max(1, ...[...byRow.values()].map((nodes) => nodes.length));
  const width = widest * nodeWidth + (widest - 1) * gapX;
  const placed = new Map<string, PlacedNode>();
  rows.forEach((row, index) => {
    const nodes = byRow.get(row) ?? [];
    const rowWidth = nodes.length * nodeWidth + (nodes.length - 1) * gapX;
    const left = (width - rowWidth) / 2;
    nodes.forEach((node, at) => placed.set(node.id, { node, row, x: left + at * (nodeWidth + gapX), y: index * (nodeHeight + gapY) }));
  });
  const height = rows.length * nodeHeight + (rows.length - 1) * gapY;

  let right = width;
  const edges = links.edges.flatMap((edge): PlacedEdge[] => {
    const from = placed.get(edge.from);
    const to = placed.get(edge.to);
    if (from === undefined || to === undefined) return [];
    // A relation that skips rows runs down a lane right of the boxes in the rows it passes, not through them.
    const low = Math.min(from.row, to.row);
    const high = Math.max(from.row, to.row);
    const between = [...placed.values()].filter((each) => each.row > low && each.row < high);
    const lane = between.length === 0 ? undefined : Math.max(...between.map((each) => each.x + nodeWidth)) + gapX / 2;
    if (lane !== undefined) right = Math.max(right, lane + gapX / 2);
    return [{ from: edge.from, to: edge.to, relations: edge.relations, named: onlyNamed(edge.relations), path: pathBetween(from, to, size, lane) }];
  });
  return { nodes: [...placed.values()], edges, width: right, height };
}

/**
 * A curve from the upstream node to the downstream one: bottom to top when it runs down the rows, top to bottom when
 * a relation runs up them, and a loop below the row between two nodes of the same row. With a `lane`, it leaves into
 * the gap next to its start, runs along the lane past the rows between, and comes in from the gap next to its end.
 */
export function pathBetween(from: PlacedNode, to: PlacedNode, size: LayoutSize, lane?: number): string {
  const { nodeWidth, nodeHeight, gapY } = size;
  const x1 = from.x + nodeWidth / 2;
  const x2 = to.x + nodeWidth / 2;
  if (from.row === to.row) {
    const y = from.y + nodeHeight;
    const dip = y + gapY * 0.6;
    return `M ${x1} ${y} C ${x1} ${dip}, ${x2} ${dip}, ${x2} ${y}`;
  }
  const down = from.row < to.row;
  const y1 = down ? from.y + nodeHeight : from.y;
  const y2 = down ? to.y : to.y + nodeHeight;
  if (lane !== undefined) {
    const out = down ? y1 + gapY / 2 : y1 - gapY / 2;
    const back = down ? y2 - gapY / 2 : y2 + gapY / 2;
    return `M ${x1} ${y1} C ${x1} ${out}, ${lane} ${out}, ${lane} ${out} L ${lane} ${back} C ${lane} ${back}, ${x2} ${back}, ${x2} ${y2}`;
  }
  const middle = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${middle}, ${x2} ${middle}, ${x2} ${y2}`;
}
