import { describe, expect, it, vi } from "vitest";

import {
  compareSidebarPlaces,
  createSidebarOrderController,
  describeMove,
  dropIndex,
  inSidebarOrder,
  moveKey,
  stepKey,
  withPinnedAt,
  type SidebarOrderRow,
} from "./sidebarOrder.ts";

const rows = (...ids: string[]): SidebarOrderRow[] => ids.map((id) => ({ id, target: `t-${id}` }));

/** A promise the test settles by hand. */
function deferred(): { promise: Promise<void>; resolve(): void; reject(error: unknown): void } {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe("ordering sidebar rows by their place", () => {
  it("puts placed rows first by place and leaves unplaced ones in the order they came", () => {
    const listed = [
      { id: "a", sidebar_position: null },
      { id: "b", sidebar_position: 2 },
      { id: "c" },
      { id: "d", sidebar_position: 0 },
      { id: "e", sidebar_position: 2 },
    ];
    expect(inSidebarOrder(listed).map((row) => row.id)).toEqual(["d", "b", "e", "a", "c"]);
    const unplaced = [{ id: "x" }, { id: "y", sidebar_position: null }];
    expect(inSidebarOrder(unplaced)).toBe(unplaced);
    expect(compareSidebarPlaces(undefined, null)).toBe(0);
    expect(compareSidebarPlaces(3, null)).toBeLessThan(0);
  });

  it("drops a row's place when pinning or unpinning moves it to another section, and keeps it otherwise", () => {
    const pinned = { id: "a", pinned_at: "2026-12-12T00:00:00.000Z", sidebar_position: 3 };
    expect(withPinnedAt(pinned, "2026-12-12T00:00:00.000Z")).toEqual(pinned);
    expect(withPinnedAt(pinned, null)).toEqual({ id: "a", pinned_at: null, sidebar_position: null });
    const unpinned = { id: "b", pinned_at: null, sidebar_position: 1 };
    expect(withPinnedAt(unpinned, null)).toEqual(unpinned);
    expect(withPinnedAt(unpinned, "2026-12-12T00:00:01.000Z")).toEqual({
      id: "b",
      pinned_at: "2026-12-12T00:00:01.000Z",
      sidebar_position: null,
    });
  });

  it("moves and steps a key, and says when nothing moves", () => {
    const keys = ["a", "b", "c", "d"];
    expect(moveKey(keys, "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveKey(keys, "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveKey(keys, "b", 1)).toBe(keys);
    expect(moveKey(keys, "b", 99)).toEqual(["a", "c", "d", "b"]);
    expect(moveKey(keys, "z", 0)).toBe(keys);
    expect(stepKey(keys, "b", -1)).toEqual(["b", "a", "c", "d"]);
    expect(stepKey(keys, "b", 1)).toEqual(["a", "c", "b", "d"]);
    expect(stepKey(keys, "a", -1)).toBeUndefined();
    expect(stepKey(keys, "d", 1)).toBeUndefined();
  });

  it("lands a dragged row after the other rows whose middles are above the pointer", () => {
    const middles = [10, 30, 50];
    expect(dropIndex(middles, 0)).toBe(0);
    expect(dropIndex(middles, 10)).toBe(0);
    expect(dropIndex(middles, 11)).toBe(1);
    expect(dropIndex(middles, 49)).toBe(2);
    expect(dropIndex(middles, 200)).toBe(3);
    expect(dropIndex([], 5)).toBe(0);
  });

  it("describes a move for a screen reader", () => {
    expect(describeMove("#dev", 1, 7, "pinned")).toBe("Moved #dev to position 2 of 7 in Pinned.");
    expect(describeMove("@scout", 0, 3, "dms")).toBe("Moved @scout to position 1 of 3 in Direct messages.");
  });
});

describe("sending sidebar orders", () => {
  it("shows an order at once, sends it, fetches the lists again, and only then shows the server's", async () => {
    const sent = deferred();
    const refreshed = deferred();
    const send = vi.fn(() => sent.promise);
    const refresh = vi.fn(() => refreshed.promise);
    const onFailed = vi.fn();
    const controller = createSidebarOrderController({ send, refresh, onFailed });
    const seen: ReadonlyMap<string, number>[] = [];
    controller.subscribe(() => seen.push(controller.getSnapshot()));

    controller.reorder("channels", rows("c", "a", "b"));
    expect(controller.getSnapshot()).toEqual(new Map([["c", 0], ["a", 1], ["b", 2]]));
    expect(send).toHaveBeenCalledWith("channels", ["t-c", "t-a", "t-b"]);

    sent.resolve();
    await flush();
    expect(refresh).toHaveBeenCalledWith("channels");
    expect(controller.getSnapshot().size).toBe(3);

    refreshed.resolve();
    await flush();
    expect(controller.getSnapshot().size).toBe(0);
    expect(onFailed).not.toHaveBeenCalled();
    expect(seen).toHaveLength(2);
  });

  it("sends only the latest of the orders given while one is on its way, and keeps showing it meanwhile", async () => {
    const first = deferred();
    const sends: Array<readonly string[]> = [];
    const send = vi.fn((_section: string, targets: readonly string[]) => {
      sends.push(targets);
      return sends.length === 1 ? first.promise : Promise.resolve();
    });
    const refresh = vi.fn(() => Promise.resolve());
    const controller = createSidebarOrderController({ send, refresh, onFailed: vi.fn() });

    controller.reorder("pinned", rows("a", "b", "c"));
    controller.reorder("pinned", rows("b", "a", "c"));
    controller.reorder("pinned", rows("c", "b", "a"));
    // Another section goes on its own.
    controller.reorder("dms", rows("x", "y"));
    expect(controller.getSnapshot().get("c")).toBe(0);
    expect(controller.getSnapshot().get("x")).toBe(0);

    first.resolve();
    await flush();
    await flush();
    expect(sends).toEqual([["t-a", "t-b", "t-c"], ["t-x", "t-y"], ["t-c", "t-b", "t-a"]]);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().size).toBe(0);
  });

  it("drops the shown order and tells the owner when the last order fails, but not when a later one follows a failure", async () => {
    const onFailed = vi.fn();
    const failing = deferred();
    let calls = 0;
    const controller = createSidebarOrderController({
      send: () => {
        calls += 1;
        return calls === 1 ? failing.promise : Promise.reject(new Error("still down"));
      },
      refresh: () => Promise.resolve(),
      onFailed,
    });

    controller.reorder("channels", rows("a", "b"));
    controller.reorder("channels", rows("b", "a"));
    failing.reject(new Error("down"));
    await flush();
    await flush();
    expect(calls).toBe(2);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith("channels", new Error("still down"));
    expect(controller.getSnapshot().size).toBe(0);
  });
});
