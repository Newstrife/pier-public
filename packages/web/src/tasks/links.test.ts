import { describe, expect, it } from "vitest";

import type { LinkNodeDto, LinksResponse } from "@pier/shared/protocol";

import { alsoLabel, collabParts, countItems, handsLabel, nodeLabel, outline, relationsLabel } from "./links.ts";

const task = (ref: string, side: LinkNodeDto["side"], depth: number): LinkNodeDto => ({
  id: ref,
  kind: "task",
  side,
  depth,
  ref,
  title: `title of ${ref}`,
  status: "done",
  assignee: "scout",
  created_by: "bob",
  prs: [],
  reports: [],
});

const chain: LinksResponse = {
  center: "T-576",
  nodes: [
    task("T-576", "center", 0),
    {
      id: "dm:alice+bob:492",
      kind: "message",
      side: "up",
      depth: 1,
      ref: "dm:alice+bob:492",
      conversation_target: "@bob",
      seq: 492,
      conversation_kind: "dm",
      sender_handle: "alice",
      excerpt: "How should the iOS app work?",
    },
    task("T-577", "down", 1),
    task("T-578", "down", 1),
    { id: "D-82", kind: "doc", side: "down", depth: 1, ref: "D-82", title: "iOS routes" },
    task("T-585", "down", 2),
    task("T-590", "down", 2),
  ],
  edges: [
    { from: "dm:alice+bob:492", to: "T-576", relations: ["named_in_brief"], at: "T-576:2" },
    { from: "T-576", to: "T-577", relations: ["made_from"], at: "T-576:15" },
    { from: "T-576", to: "T-578", relations: ["made_from", "named_in_result"], at: "T-576:15" },
    { from: "T-576", to: "D-82", relations: ["named_in_result"] },
    { from: "T-578", to: "T-585", relations: ["named_in_brief"], at: "T-585:2" },
    { from: "T-577", to: "T-590", relations: ["needed_by"] },
    { from: "T-578", to: "T-590", relations: ["needed_by"] },
  ],
  truncated: false,
};

describe("outline", () => {
  it("lists what the center came from above it and what it led to below, each once, with its other relations beside it", () => {
    const { center, up, down } = outline(chain);
    expect(center?.id).toBe("T-576");
    expect(up.map((item) => [item.node.id, item.named, item.at])).toEqual([["dm:alice+bob:492", true, "T-576:2"]]);
    expect(down.map((item) => item.node.id)).toEqual(["T-577", "T-578", "D-82"]);
    const [made, both] = down;
    expect(made?.children.map((item) => item.node.id)).toEqual(["T-590"]);
    expect(both?.named).toBe(false);
    expect(both?.children.map((item) => [item.node.id, item.named])).toEqual([["T-585", true]]);
    // T-590 needs both: it is listed under the first, and the second is named beside it.
    expect(made?.children[0]?.also).toEqual([{ id: "T-578", relations: ["needed_by"], incoming: true }]);
    expect(countItems(down)).toBe(5);
    // What the outline nests is not listed again beside it.
    expect(both?.also).toEqual([]);
  });

  it("keeps a relation that crosses from below the center to above it, with one of its ends", () => {
    // A's brief names B (above A); C was made in A's workroom (below A); B needs C.
    const crossing = outline({
      center: "T-1",
      nodes: [task("T-1", "center", 0), task("T-2", "up", 1), task("T-3", "down", 1)],
      edges: [
        { from: "T-2", to: "T-1", relations: ["named_in_brief"], at: "T-1:2" },
        { from: "T-1", to: "T-3", relations: ["made_from"], at: "T-1:3" },
        { from: "T-3", to: "T-2", relations: ["needed_by"] },
      ],
      truncated: false,
    });
    expect(crossing.down[0]?.also).toEqual([{ id: "T-2", relations: ["needed_by"], incoming: false }]);
    expect(crossing.up[0]?.also).toEqual([]);
    expect(alsoLabel("needed_by", false)).toBe("needed by");
  });

  it("says each relation from the side of the item it labels", () => {
    expect(relationsLabel(["made_from", "named_in_result"], "down")).toBe("made here · named in result");
    expect(relationsLabel(["made_from", "needed_by"], "up")).toBe("made from · needed first");
    expect(relationsLabel(["needed_by"], "down")).toBe("waits for it");
    expect(relationsLabel(["outcome", "named_in_brief"], "down")).toBe("part of it · brief names it");
    expect(relationsLabel(["outcome"], "up")).toBe("the work it is part of");
    expect(alsoLabel("outcome", true)).toBe("part of");
  });

  it("names a thread by the message it is under", () => {
    expect(
      nodeLabel({
        id: "thread:#general:12",
        kind: "thread",
        side: "center",
        depth: 0,
        root: "#general:12",
        conversation_target: "#general",
        seq: 12,
        conversation_kind: "channel",
        sender_handle: "alice",
        excerpt: "",
      }),
    ).toBe("Thread under #general:12");
  });

  it("still shows a node no edge places", () => {
    const lone = outline({ ...chain, nodes: [...chain.nodes, task("T-9", "down", 1)] });
    expect(lone.down.map((item) => item.node.id)).toContain("T-9");
  });
});

describe("collabParts", () => {
  const worked = {
    ...(task("T-9", "down", 1) as Extract<LinkNodeDto, { kind: "task" }>),
    created_by: "alice",
    collab: {
      holders: ["bob", "carol", "bob"],
      asks: [
        { from: "bob", to: "carol", waiting_on: "answer", state: "moved_on", by: "bob", at: "T-9:5" },
        { from: "bob", to: "alice", waiting_on: "answer", state: "answered", by: "alice", at: "T-9:6" },
        { from: "bob", to: "alice", waiting_on: "approval", state: "waiting", at: "T-9:8" },
      ],
      reviews: [
        { pr: "o/r#7", url: "https://github.com/o/r/pull/7", kind: "code", head: "aaaaaaa", status: "completed" },
        { pr: "o/r#7", url: "https://github.com/o/r/pull/7", kind: "code", head: "bbbbbbb", status: "failed" },
      ],
    },
  } as const;

  it("tells the change of hands, each ask and how it ended, and each review by pull request and commit", () => {
    expect(collabParts(worked)).toEqual([
      "alice → bob → carol → bob",
      "asked carol: moved on by bob",
      "asked alice: answered",
      "asked alice for approval: waiting",
      "Codex code review of #7 at aaaaaaa: completed",
      "Codex code review of #7 at bbbbbbb: failed",
    ]);
    expect(collabParts(worked, true)).toEqual(["alice → bob → carol → bob", "waits on alice", "2 reviews"]);
  });

  it("says nothing of a Task made for its own maker and never asked about, nor of one the reader may not see", () => {
    expect(collabParts({ ...worked, collab: { ...worked.collab, asks: worked.collab.asks.slice(0, 2) } }, true)).toEqual(["alice → bob → carol → bob", "2 asks", "2 reviews"]);
    expect(handsLabel({ ...worked, created_by: "bob", collab: { holders: ["bob"], asks: [], reviews: [] } })).toBeNull();
    expect(collabParts({ ...worked, created_by: "bob", collab: { holders: ["bob"], asks: [], reviews: [] } })).toEqual([]);
    expect(collabParts(task("T-10", "down", 1) as Extract<LinkNodeDto, { kind: "task" }>)).toEqual([]);
  });
});
