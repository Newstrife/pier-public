import { describe, expect, it } from "vitest";

import type { CollabActorDto, CollabEdgeDto } from "@pier/shared/protocol";

import { startOfDay } from "../time.ts";
import { dealingsOf, describeCounts, interactionCounts, LABEL_SIZE, labelSize, layout, lineOpacity, MAP_HEIGHT, MAP_SIZE, MAP_WIDTH, ringLabels, sinceOf } from "./graph.ts";

const edge = (from: string, to: string, counts: Partial<CollabEdgeDto> = {}): CollabEdgeDto => ({
  from,
  to,
  mention: 0,
  dm: 0,
  task: 0,
  ask: 0,
  ask_waited_ms: 0,
  ask_open: 0,
  ...counts,
});
const agent = (handle: string): CollabActorDto => ({ handle, kind: "agent", display_name: handle });

describe("startOfDay", () => {
  it("is midnight where the page shows days", () => {
    // 01:30 in Shanghai on the 12th is 17:30 UTC on the 11th.
    const now = new Date("2026-12-11T17:30:00Z");
    expect(startOfDay(now, "Asia/Shanghai").toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(startOfDay(now, "UTC").toISOString()).toBe("2026-12-11T00:00:00.000Z");
    // Milliseconds past the second do not move midnight.
    expect(startOfDay(new Date("2026-12-11T12:00:00.789Z"), "UTC").toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(startOfDay(now, "America/Los_Angeles").toISOString()).toBe("2026-12-11T08:00:00.000Z");
  });

  it("finds midnight across a change of clocks", () => {
    // Clocks went forward at 02:00 on 8 March 2026 in Los Angeles: midnight was still PST (UTC−8).
    expect(startOfDay(new Date("2026-03-08T20:00:00Z"), "America/Los_Angeles").toISOString()).toBe("2026-03-08T08:00:00.000Z");
    // Clocks went back at 02:00 on 1 November 2026: midnight was still PDT (UTC−7).
    expect(startOfDay(new Date("2026-11-01T20:00:00Z"), "America/Los_Angeles").toISOString()).toBe("2026-11-01T07:00:00.000Z");
  });

  it("starts a day whose midnight the clocks jump over when they jump", () => {
    // Cairo went from 00:00 to 01:00 on 24 April 2026: the day began at 01:00 EEST, 22:00 UTC the day before.
    expect(startOfDay(new Date("2026-04-24T12:00:00Z"), "Africa/Cairo").toISOString()).toBe("2026-04-23T22:00:00.000Z");
  });

  it("counts 7 and 30 days back from now", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    expect(sinceOf("7d", now, "UTC").toISOString()).toBe("2026-12-04T12:00:00.000Z");
    expect(sinceOf("30d", now, "UTC").toISOString()).toBe("2026-11-11T12:00:00.000Z");
  });
});

describe("layout", () => {
  it("puts the person at the top and the busiest next, and draws the busier line thicker", () => {
    const actors = [agent("max"), agent("pick"), { handle: "alice", kind: "human" as const, display_name: "Alice" }, agent("tibo")];
    const edges = [edge("pick", "tibo", { ask: 9, mention: 1 }), edge("pick", "alice", { ask: 2 }), edge("tibo", "pick", { mention: 1 })];
    const { nodes, paths } = layout(actors, edges);
    expect(nodes.map((node) => [node.actor.handle, node.received])).toEqual([
      ["alice", 2],
      ["tibo", 10],
      ["pick", 1],
      ["max", 0],
    ]);
    expect(nodes[0]?.y).toBeLessThan(nodes[2]?.y ?? 0);
    expect(nodes[1]?.r).toBeGreaterThan(nodes[3]?.r ?? Infinity);
    expect(paths.map((path) => `${path.edge.from}→${path.edge.to} ${path.total}`)).toEqual(["pick→tibo 10", "pick→alice 2", "tibo→pick 1"]);
    expect(paths[0]?.width).toBeGreaterThan(paths[2]?.width ?? Infinity);
    // The two directions between pick and tibo are two lines.
    expect(paths[0]?.d).not.toBe(paths[2]?.d);
  });
});

describe("dealingsOf", () => {
  it("adds up whom one reached and who reached them, and the waiting both ways", () => {
    const edges = [
      edge("pick", "tibo", { ask: 2, ask_waited_ms: 60_000, ask_open: 1 }),
      edge("pick", "alice", { mention: 3 }),
      edge("scout", "pick", { task: 1, ask: 1, ask_waited_ms: 5_000 }),
    ];
    const pick = dealingsOf("pick", edges);
    expect(pick.out).toEqual({ mention: 3, dm: 0, task: 0, ask: 2 });
    expect(pick.in).toEqual({ mention: 0, dm: 0, task: 1, ask: 1 });
    expect(pick.reached).toEqual([
      { handle: "alice", total: 3 },
      { handle: "tibo", total: 2 },
    ]);
    expect(pick.reachedBy).toEqual([{ handle: "scout", total: 2 }]);
    expect([pick.waitedOnOthers, pick.othersWaited, pick.stillWaiting]).toEqual([60_000, 5_000, 0]);
    expect(describeCounts(pick.out)).toBe("3 @ · 2 asks");
  });
});

describe("the collaboration overview", () => {
  it("counts every direction and kind once, excluding the wait duration and open count", () => {
    expect(interactionCounts([
      edge("ada", "keel", { mention: 3, task: 5 }),
      edge("keel", "ada", { mention: 1, dm: 2, ask: 1, ask_open: 1, ask_waited_ms: 600 }),
    ])).toEqual({ mention: 4, dm: 2, task: 5, ask: 1 });
    expect(interactionCounts([])).toEqual({ mention: 0, dm: 0, task: 0, ask: 0 });
  });

  it("keeps the names at least 12 pixels on screen however small the map is drawn", () => {
    expect(labelSize(MAP_WIDTH, MAP_HEIGHT)).toBe(LABEL_SIZE);
    expect(labelSize(MAP_WIDTH * 2, MAP_HEIGHT * 2)).toBe(LABEL_SIZE);
    // 375 pixels wide: the map is about 325 pixels wide, half its own size.
    expect(labelSize(325, 2000) * (325 / MAP_WIDTH)).toBeCloseTo(12);
    // Limited by the height (60dvh) rather than the width.
    expect(labelSize(2000, MAP_HEIGHT / 2)).toBeCloseTo(24);
    expect(labelSize(0, 0)).toBe(LABEL_SIZE);
    expect(labelSize(50, 50)).toBe(2 * LABEL_SIZE);
  });

  it("leaves space for arrows, fits long names, and prioritizes the chosen participant on a busy map", () => {
    const actors = Array.from({ length: 40 }, (_, index) => agent(`person-with-a-very-long-name-${String(index).padStart(2, "0")}`));
    const { nodes, paths } = layout(actors, actors.map(({ handle }, index) => edge(handle, actors[(index + 1) % actors.length]!.handle, { dm: 300 })));
    expect(paths).toHaveLength(40);
    expect(paths.every((path) => !path.fitsCount)).toBe(true);
    for (const [index, node] of nodes.entries()) {
      const next = nodes[(index + 1) % nodes.length]!;
      expect(Math.hypot(next.x - node.x, next.y - node.y)).toBeGreaterThan(next.r + node.r);
    }
    const visible = ringLabels(nodes, []);
    const hidden = nodes.find(({ actor }) => !visible.has(actor.handle))!.actor.handle;
    const chosen = ringLabels(nodes, [hidden]);
    expect(chosen.has(hidden)).toBe(true);
    for (const [name, label] of chosen) {
      expect(Math.abs(label.x - MAP_SIZE / 2) + label.width / 2).toBeLessThan(MAP_WIDTH / 2);
      expect(label.text.endsWith("…")).toBe(true);
      for (const [other, neighbor] of chosen) {
        if (name === other || Math.abs(label.y - neighbor.y) >= 22) continue;
        expect(Math.abs(label.x - neighbor.x)).toBeGreaterThanOrEqual((label.width + neighbor.width) / 2);
      }
    }
    // Drawn at half size, as on a phone, the names grow in the map's units and still fit and keep apart.
    const size = labelSize(MAP_WIDTH / 2, MAP_HEIGHT);
    expect(size).toBeGreaterThan(LABEL_SIZE);
    const large = ringLabels(nodes, [hidden], size);
    expect(large.has(hidden)).toBe(true);
    for (const [name, label] of large) {
      expect(Math.abs(label.x - MAP_SIZE / 2) + label.width / 2).toBeLessThan(MAP_WIDTH / 2);
      // The drawing runs from -12 to MAP_SIZE + 12 (the viewBox): the names at the top and bottom are not cut off.
      expect(label.y - size / 2).toBeGreaterThanOrEqual(-12);
      expect(label.y + size / 2).toBeLessThanOrEqual(MAP_SIZE + 12);
      expect(label.text.length).toBeLessThan(chosen.get(name)?.text.length ?? Infinity);
      for (const [other, neighbor] of large) {
        if (name === other || Math.abs(label.y - neighbor.y) >= size + 4) continue;
        expect(Math.abs(label.x - neighbor.x)).toBeGreaterThanOrEqual((label.width + neighbor.width) / 2);
      }
    }
    // A few large nodes at the top and bottom of the ring, drawn small: their names are in the drawing, clear of the circles.
    const few = layout([agent("top"), agent("bottom")], [edge("top", "bottom", { dm: 3 })]).nodes;
    for (const big of [labelSize(270, 2000), 2 * LABEL_SIZE]) {
      const placed = ringLabels(few, [], big);
      expect(placed.size).toBe(2);
      for (const node of few) {
        const label = placed.get(node.actor.handle)!;
        expect(label.y - big / 2).toBeGreaterThanOrEqual(-12);
        expect(label.y + big / 2).toBeLessThanOrEqual(MAP_SIZE + 12);
        expect(Math.abs(label.y - node.y) - big / 2).toBeGreaterThan(node.r + 4);
      }
    }
    expect(lineOpacity(1, 100, 500)).toBeLessThan(lineOpacity(1, 100, 20));
    expect(lineOpacity(100, 100, 500)).toBeGreaterThan(lineOpacity(5, 100, 500));
  });
});
