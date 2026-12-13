import { describe, expect, it } from "vitest";

import type { LinkEdgeDto, LinkNodeDto } from "@pier/shared/protocol";

import { layoutLinks } from "./linkLayout.ts";

const task = (ref: string, side: LinkNodeDto["side"], depth: number): LinkNodeDto => ({
  id: ref,
  kind: "task",
  side,
  depth,
  ref,
  title: ref,
  status: "todo",
  assignee: null,
  created_by: null,
  prs: [],
  reports: [],
});
const SIZE = { nodeWidth: 100, nodeHeight: 40, gapX: 20, gapY: 60 };

describe("layoutLinks", () => {
  it("puts upstream rows above the center and downstream rows below, each node under what it came from", () => {
    const edges: LinkEdgeDto[] = [
      { from: "T-9", to: "T-1", relations: ["made_from"] },
      { from: "T-1", to: "T-2", relations: ["made_from"] },
      { from: "T-1", to: "T-3", relations: ["made_from"] },
      // Found in the opposite order to their parents.
      { from: "T-3", to: "T-4", relations: ["needed_by"] },
      { from: "T-2", to: "T-5", relations: ["named_in_brief"] },
    ];
    const layout = layoutLinks(
      { center: "T-1", nodes: [task("T-1", "center", 0), task("T-9", "up", 1), task("T-2", "down", 1), task("T-3", "down", 1), task("T-4", "down", 2), task("T-5", "down", 2)], edges, truncated: false },
      SIZE,
    );
    const at = new Map(layout.nodes.map((placed) => [placed.node.id, placed]));
    expect([at.get("T-9")?.y, at.get("T-1")?.y, at.get("T-2")?.y, at.get("T-4")?.y]).toEqual([0, 100, 200, 300]);
    expect((at.get("T-5")?.x ?? 0) < (at.get("T-4")?.x ?? 0)).toBe(true);
    expect(layout).toMatchObject({ width: 220, height: 340 });
    expect(layout.edges.find((edge) => edge.to === "T-5")?.named).toBe(true);
    // From the bottom of T-1 to the top of T-2.
    expect(layout.edges.find((edge) => edge.to === "T-2")?.path).toMatch(/^M 110 140 C .* 50 200$/);
  });

  it("draws a relation that runs up the rows around the boxes between, from the top of one node to the bottom of the other", () => {
    const layout = layoutLinks(
      {
        center: "T-1",
        nodes: [task("T-1", "center", 0), task("T-2", "up", 1), task("T-3", "down", 1)],
        edges: [
          { from: "T-2", to: "T-1", relations: ["named_in_brief"] },
          { from: "T-1", to: "T-3", relations: ["made_from"] },
          { from: "T-3", to: "T-2", relations: ["needed_by"] },
        ],
        truncated: false,
      },
      SIZE,
    );
    // The center's box is between the two: the line goes right of it, and the graph widens to hold the lane.
    expect(layout.edges.find((edge) => edge.from === "T-3")?.path).toBe("M 50 200 C 50 170, 110 170, 110 170 L 110 70 C 110 70, 50 70, 50 40");
    expect(layout.width).toBe(120);
    // Neighbouring rows keep the plain curve.
    expect(layout.edges.find((edge) => edge.to === "T-3")?.path).toBe("M 50 140 C 50 170, 50 170, 50 200");
  });
});
