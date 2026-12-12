import type { CollabEdgeDto } from "@pier/shared/protocol";

import { totalOf } from "./graph.ts";
import type { Network, VisibleNetwork } from "./network.ts";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Node extends Point {
  readonly handle: string;
  readonly radius: number;
  readonly labelWidth: number;
  readonly waiting: boolean;
}

// Slots leave room for HTML labels at their actual font size, including on a phone.
// They are ordered from the two hubs outwards. Only the horizontal dimension scales with the pane.
function positions(count: number, width: number, compact: boolean) {
  const center = count <= 2 ? 97 : compact ? 185 : count <= 4 ? 219 : 257;
  const slots: [number, number][] = [[compact ? 22 : 31, center], [compact ? 78 : 69, center]];
  if (compact) {
    slots.push([36, 23], [64, 23], [21, 322], [79, 322], [11, 65], [89, 65]);
  } else {
    slots.push([36, 76], [64, 76], [22, 416], [78, 416], [16, 128], [84, 128]);
    slots.push([6, 250], [94, 250], [6, 24], [94, 24], [20, 23], [80, 23], [6, 393], [94, 393], [41, 460], [59, 460]);
  }
  if (count === 3) slots[2] = [50, compact ? 21 : 37];
  const points = slots.slice(0, count).map(([x, y]) => ({ x: Math.round(width * x / 100), y }));
  return { points, center, height: count <= 4 ? center + 129 : compact ? 402 : count <= 8 ? 512 : 551 };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Bring frequent partners together, keeping the busiest pair and the inner and outer groups stable. */
function neighbors(handles: string[], points: Point[], edges: CollabEdgeDto[]) {
  const at = new Map(handles.map((h, i) => [h, points[i]!]));
  function cost() {
    return edges.reduce((sum, e) => sum + distance(at.get(e.from)!, at.get(e.to)!) * Math.sqrt(totalOf(e)), 0);
  }
  function swap(a: string, b: string) {
    const first = at.get(a)!;
    at.set(a, at.get(b)!);
    at.set(b, first);
  }
  let best = cost();
  for (let i = 2; i < handles.length; i++) {
    for (let j = i + 1; j < (i < 8 ? Math.min(8, handles.length) : handles.length); j++) {
      swap(handles[i]!, handles[j]!);
      const score = cost();
      if (score < best) best = score;
      else swap(handles[i]!, handles[j]!);
    }
  }
  return at;
}

function inside(p: Point, node: Node): boolean {
  const dx = Math.abs(p.x - node.x);
  const dy = p.y - node.y;
  const textWidth = Math.min(node.labelWidth, Math.max(node.waiting ? 76 : 48, 8 * (node.handle.length + 1)));
  return (dx < node.radius + 6 && Math.abs(dy) < node.radius + 6) ||
    (dy >= node.radius && dy < node.radius + (node.waiting ? 62 : 44) && dx < textWidth / 2 + 3);
}

function curve(a: Node, b: Node, bow: number, others: Node[], width: number, center: number) {
  const length = distance(a, b);
  const cx = (a.x + b.x) / 2 + (b.y - a.y) / length * bow;
  const cy = (a.y + b.y) / 2 - (b.x - a.x) / length * bow;
  const point = (t: number) => ({
    x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * cx + t ** 2 * b.x,
    y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * cy + t ** 2 * b.y,
  });
  // Trim the curve at each avatar or name. Score alternative bends against the other labels.
  let start = 0;
  let end = 1;
  while (start < 0.9 && inside(point(start), a)) start += 0.01;
  while (end > 0.1 && inside(point(end), b)) end -= 0.01;
  let penalty = end <= start + 0.08 ? 100 : 0;
  for (let t = start; t <= end; t += 0.04) {
    const p = point(t);
    const dx = Math.abs(p.x - width / 2);
    const nearPair = dx < Math.min(92, width * 0.14) && p.y > center - 64 && p.y < center + 67;
    if (nearPair || p.x < 6 || p.x > width - 6 || p.y < 5 || others.some((n) => inside(p, n))) penalty++;
  }
  const p = point(start);
  const q = point(end);
  const middle = point((start + end) / 2);
  const controlX = 2 * middle.x - (p.x + q.x) / 2;
  const controlY = 2 * middle.y - (p.y + q.y) / 2;
  const angle = Math.atan2(q.y - controlY, q.x - controlX) * 180 / Math.PI;
  const d = `M${p.x} ${p.y} Q${controlX} ${controlY} ${q.x} ${q.y}`;
  return { penalty, d, tip: `translate(${q.x} ${q.y}) rotate(${angle})`, middle };
}

export function layout(view: VisibleNetwork, net: Network, width: number, compact: boolean) {
  const { handles, edges, main, back } = view;
  const { points, center, height } = positions(handles.length, width, compact);
  const at = neighbors(handles, points, edges);
  const nodes = handles.map((handle, i): Node => {
    const point = at.get(handle)!;
    const cap = compact ? (i < 2 ? 95 : width * 0.23) : width * 0.15;
    return {
      ...point, handle, waiting: net.waits.has(handle),
      radius: i < 2 ? 24 : !compact && i < 8 ? 18 : 14,
      labelWidth: Math.floor(Math.min(cap, 2 * Math.min(point.x, width - point.x) - 2)),
    };
  });
  const map = new Map(nodes.map((node) => [node.handle, node]));
  const biggest = Math.max(1, ...edges.map(totalOf));
  const paths = edges.map((edge) => {
    const a = map.get(edge.from)!;
    const b = map.get(edge.to)!;
    const central = edge === main || edge === back;
    const bend = central ? (compact ? 64 : 86) : Math.min(56, distance(a, b) * 0.22);
    const others = nodes.filter((node) => node !== a && node !== b);
    let path = curve(a, b, bend, others, width, center);
    if (!central && path.penalty) {
      // Keep opposite arrows on opposite sides when both are visible.
      const both = edges.some((other) => other.from === edge.to && other.to === edge.from);
      for (const amount of both ? [12, 94] : [0, -bend, 94, -94]) {
        const alternative = curve(a, b, amount, others, width, center);
        if (alternative.penalty < path.penalty) path = alternative;
        if (!path.penalty) break;
      }
    }
    return { edge, ...path, central, width: 1 + (compact ? 4 : 6) * Math.sqrt(totalOf(edge) / biggest) };
  });
  return { nodes, paths, height, center };
}
