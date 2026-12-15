import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { schedulePrRounds, type PrRoundSchedule, type PrRoundSource } from "./prWatchSchedule.ts";

const INTERVAL = 120_000;

/** Rounds started, by the clock they started at, each ended when the test says so. */
function rounds() {
  const started: { at: number; source: PrRoundSource; end: () => void }[] = [];
  let running = 0;
  let overlapped = false;
  const run = (source: PrRoundSource): Promise<void> => {
    running += 1;
    if (running > 1) overlapped = true;
    const { promise, resolve } = Promise.withResolvers<void>();
    started.push({ at: Date.now(), source, end: resolve });
    return promise.finally(() => {
      running -= 1;
    });
  };
  return { started, run, overlapped: () => overlapped };
}

/** Starts a round that ends at once, so the next one is planned from here. */
const quick = (source: PrRoundSource): Promise<void> => {
  quickStarts.push({ at: Date.now(), source });
  return Promise.resolve();
};
let quickStarts: { at: number; source: PrRoundSource }[] = [];

let schedule: PrRoundSchedule | undefined;
let t0 = 0;
beforeEach(() => {
  vi.useFakeTimers();
  t0 = Date.now();
  quickStarts = [];
});
afterEach(async () => {
  await schedule?.stop();
  schedule = undefined;
  vi.useRealTimers();
});

const since = (at: number): number => at - t0;

describe("schedulePrRounds", () => {
  it("asks every interval after the last round ended, as before, when nothing is pushed", async () => {
    schedule = schedulePrRounds({ intervalMs: INTERVAL, run: quick });
    await vi.advanceTimersByTimeAsync(3 * INTERVAL);
    expect(quickStarts.map((each) => [since(each.at), each.source])).toEqual([[INTERVAL, "timer"], [2 * INTERVAL, "timer"], [3 * INTERVAL, "timer"]]);
  });

  it("brings the next round forward to 10 seconds after a push", async () => {
    schedule = schedulePrRounds({ intervalMs: INTERVAL, run: quick });
    await vi.advanceTimersByTimeAsync(30_000);
    schedule.soon();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(quickStarts).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(quickStarts.map((each) => [since(each.at), each.source])).toEqual([[40_000, "push"]]);
    // The round after it is an interval after it ended.
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(quickStarts.map((each) => [since(each.at), each.source])).toEqual([[40_000, "push"], [40_000 + INTERVAL, "timer"]]);
  });

  it("leaves a round due in 2 seconds where it is, and later pushes never put it off", async () => {
    schedule = schedulePrRounds({ intervalMs: INTERVAL, run: quick });
    await vi.advanceTimersByTimeAsync(INTERVAL - 2_000);
    schedule.soon();
    await vi.advanceTimersByTimeAsync(1_000);
    schedule.soon();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(quickStarts.map((each) => [since(each.at), each.source])).toEqual([[INTERVAL, "timer"]]);

    // A burst of pushes: the first sets the round, the rest neither move it nor spend more.
    await vi.advanceTimersByTimeAsync(20_000);
    schedule.soon();
    for (let i = 0; i < 4; i += 1) {
      await vi.advanceTimersByTimeAsync(2_000);
      schedule.soon();
    }
    await vi.advanceTimersByTimeAsync(2_000);
    expect(quickStarts.map((each) => [since(each.at), each.source])).toEqual([[INTERVAL, "timer"], [INTERVAL + 30_000, "push"]]);
  });

  it("keeps at least 15 seconds after the last round ended", async () => {
    schedule = schedulePrRounds({ intervalMs: INTERVAL, run: quick });
    await vi.advanceTimersByTimeAsync(INTERVAL);
    schedule.soon();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(quickStarts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(quickStarts.map((each) => [since(each.at), each.source])).toEqual([[INTERVAL, "timer"], [INTERVAL + 15_000, "push"]]);
  });

  it("asks for at most one round after the one running, never two at once", async () => {
    const { started, run, overlapped } = rounds();
    schedule = schedulePrRounds({ intervalMs: INTERVAL, run });
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(started).toHaveLength(1);
    schedule.soon();
    schedule.soon();
    schedule.soon();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started).toHaveLength(1);
    started[0]!.end();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(started.map((each) => [since(each.at), each.source])).toEqual([[INTERVAL, "timer"], [INTERVAL + 75_000, "push"]]);
    started[1]!.end();
    // Only one was asked for: the next is the interval's.
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(started.map((each) => each.source)).toEqual(["timer", "push", "timer"]);
    started[2]!.end();
    expect(overlapped()).toBe(false);
  });

  it("brings forward 5 rounds at once, then one every 2 minutes, and otherwise keeps to the interval", async () => {
    schedule = schedulePrRounds({ intervalMs: 3_600_000, run: quick });
    // A push every 20 seconds for 3 m 40 s: 5 at once, then one more once 2 minutes have refilled one.
    for (let i = 0; i < 11; i += 1) {
      schedule.soon();
      await vi.advanceTimersByTimeAsync(20_000);
    }
    const pushed = quickStarts.filter((each) => each.source === "push");
    expect(pushed.map((each) => since(each.at))).toEqual([10_000, 30_000, 50_000, 70_000, 90_000, 130_000]);
    // Spent: a push changes nothing until the allowance refills.
    const before = quickStarts.length;
    schedule.soon();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(quickStarts).toHaveLength(before);
  });

  it("goes on when a round fails", async () => {
    let calls = 0;
    schedule = schedulePrRounds({
      intervalMs: INTERVAL,
      run: async () => {
        calls += 1;
        throw new Error("boom");
      },
    });
    await vi.advanceTimersByTimeAsync(2 * INTERVAL);
    expect(calls).toBe(2);
  });

  it("starts no round after it is stopped, and waits for the one running", async () => {
    const { started, run } = rounds();
    schedule = schedulePrRounds({ intervalMs: INTERVAL, run });
    await vi.advanceTimersByTimeAsync(INTERVAL);
    schedule.soon();
    let stopped = false;
    const stopping = schedule.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(stopped).toBe(false);
    started[0]!.end();
    await stopping;
    schedule.soon();
    await vi.advanceTimersByTimeAsync(3 * INTERVAL);
    expect(started).toHaveLength(1);
    schedule = undefined;
  });
});
