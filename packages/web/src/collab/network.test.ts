import { describe, expect, it } from "vitest";

import type { CollabEdgeDto, CollabResponse } from "@pier/shared/protocol";

import { layout } from "./layout.ts";
import { ageOf, direction, duration, network, visibleNetwork } from "./network.ts";

const edge = (from: string, to: string, mention: number, extra: Partial<CollabEdgeDto> = {}): CollabEdgeDto =>
  ({ from, to, mention, dm: 0, task: 0, ask: 0, ask_open: 0, ask_waited_ms: 0, ...extra });
const at = (minute: number) => new Date(Date.UTC(2026, 11, 12, 12, minute)).toISOString();
const wait = (from: string, to: string, task: string, minute: number) =>
  edge(from, to, 0, { ask: 1, ask_open: 1, oldest_open_ask: { task, at: at(minute) } });

function summary(edges: CollabEdgeDto[]): CollabResponse {
  const handles = new Set(edges.flatMap((e) => [e.from, e.to]));
  return {
    edges, since: at(0), until: at(60),
    actors: [...handles].map((handle) => ({ handle, display_name: handle, kind: handle === "ada" ? "human" : "agent" })),
  };
}

describe("the collaboration map", () => {
  it("distinguishes two-way volume from the busiest direction and keeps response samples on their own line", () => {
    const oneWay = edge("pip", "ada", 100);
    const a = edge("kai", "fox", 70);
    const b = edge("fox", "kai", 50, { ask: 3, replies: { count: 3, median_ms: 42_000 } });
    const data = summary([oneWay, a, b]);
    const net = network(data, "ada");
    expect(net.pair).toBe(a);
    expect(net.pairTotal(a)).toBe(123);
    expect(net.pairTotal(oneWay)).toBe(100);
    expect(net.reply).toBe(b);
    expect(net.waiting).toEqual([]);
    expect(visibleNetwork(data, net, undefined, true)).toMatchObject({ main: a, back: b });
    expect(visibleNetwork(data, net, direction(oneWay), true)).toMatchObject({ main: oneWay, back: undefined });
    expect(duration(42_000)).toBe("42s");
    expect(duration(0)).toBe("<1s");
    expect(duration(60_000)).toBe("1m");
  });

  it("puts my asks first, then the oldest elsewhere, without summing ages or relying on items", () => {
    const data = summary([
      wait("fox", "ari", "T-1", 30), wait("kai", "ada", "T-2", 55),
      wait("kai", "ari", "T-3", 5), wait("pip", "sol", "T-4", 10),
    ]);
    const net = network(data, "ada");
    expect(net.waiting.map((w) => [w.handle, w.count, w.oldest?.task, ageOf(w, data.until)])).toEqual([
      ["ada", 1, "T-2", "5m"], ["ari", 2, "T-3", "55m"], ["sol", 1, "T-4", "50m"],
    ]);
    const old = network(summary([edge("kai", "ada", 0, { ask: 2, ask_open: 1, ask_waited_ms: 3000 })]), "ada");
    expect(ageOf(old.waiting[0]!, data.until)).toBeUndefined();
    expect(old.reply).toBeUndefined();
  });

  it("keeps waits, supports selecting a hidden line or participant and never invents a connection", () => {
    const hub = Array.from({ length: 38 }, (_, i) => edge("ada", `a-very-long-participant-name-${i}`, 100 - i));
    const open = wait("fox", "sol", "T-1", 12);
    const data = summary([...hub, open]);
    const net = network(data, "ada");
    const hidden = hub[37]!;
    for (const compact of [true, false]) {
      const view = visibleNetwork(data, net, undefined, compact);
      expect(view.handles).toHaveLength(compact ? 8 : 18);
      expect(view.edges).toContain(open);
      expect(view.edges).not.toContain(hidden);
      expect(visibleNetwork(data, net, direction(hidden), compact).main).toBe(hidden);
      expect(visibleNetwork(data, net, { kind: "actor", handle: hidden.to }, compact).edges).toEqual([hidden]);
      for (const width of compact ? [270, 350, 579] : [580, 750]) {
        const { nodes, paths, height } = layout(view, net, width, compact);
        expect(paths.map((p) => p.edge)).toEqual(view.edges);
        for (const node of nodes) {
          expect(node.x - node.labelWidth / 2).toBeGreaterThanOrEqual(0);
          expect(node.x + node.labelWidth / 2).toBeLessThanOrEqual(width);
          expect(node.y + node.radius + 60).toBeLessThanOrEqual(height);
          for (const other of nodes) {
            if (other === node || Math.abs(node.y - other.y) > 90) continue;
            expect(Math.abs(node.x - other.x)).toBeGreaterThanOrEqual((node.labelWidth + other.labelWidth) / 2);
          }
        }
      }
    }
  });

  it("separates the two arrows, scales their widths and leaves room for the reply summary", () => {
    const data = summary([edge("ada", "kai", 32), edge("kai", "ada", 2)]);
    const net = network(data, "ada");
    const { paths, center } = layout(visibleNetwork(data, net, undefined, true), net, 320, true);
    expect(paths[0]!.width).toBeGreaterThan(paths[1]!.width);
    expect(paths[0]!.middle.y).toBeLessThan(center - 24);
    expect(paths[1]!.middle.y).toBeGreaterThan(center + 24);
  });
});
