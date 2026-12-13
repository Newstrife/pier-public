import { describe, expect, it } from "vitest";

import {
  BOOT_RECORD_LIMIT,
  formatBootTimingLog,
  isLoadingNotice,
  loadBootTimingLog,
  parseBootTimingLog,
  RESUME_RECORD_LIMIT,
  withBoot,
  withResume,
  type BootRecord,
} from "./bootTiming.ts";

const boot = (at: number, overrides: Partial<BootRecord> = {}): BootRecord => ({
  at,
  standalone: true,
  controlled: true,
  htmlFrom: "network",
  kind: "navigate",
  htmlFirstByte: 410.4,
  htmlDone: 430,
  script: 520,
  shown: 560,
  signedIn: 1_180,
  readable: 1_640,
  hiddenBeforeReadable: false,
  ...overrides,
});

describe("startup timing log", () => {
  it("keeps only the newest records", () => {
    let log = parseBootTimingLog(null);
    for (let i = 0; i < BOOT_RECORD_LIMIT + 5; i++) log = withBoot(log, boot(i));
    for (let i = 0; i < RESUME_RECORD_LIMIT + 3; i++) log = withResume(log, { at: i, hiddenMs: 1_000 });
    expect(log.boots).toHaveLength(BOOT_RECORD_LIMIT);
    expect(log.boots[0]?.at).toBe(5);
    expect(log.resumes).toHaveLength(RESUME_RECORD_LIMIT);
    expect(log.resumes[0]?.at).toBe(3);
  });

  it("reads back what it stored and drops malformed entries", () => {
    const stored = JSON.stringify({ boots: [boot(1), { at: "x" }, null], resumes: [{ at: 2, hiddenMs: 5 }, { at: 3 }] });
    expect(parseBootTimingLog(stored)).toEqual({ boots: [boot(1)], resumes: [{ at: 2, hiddenMs: 5 }] });
    expect(parseBootTimingLog("not json")).toEqual({ boots: [], resumes: [] });
    expect(parseBootTimingLog("[1,2]")).toEqual({ boots: [], resumes: [] });
  });

  it("treats unreadable storage as empty", () => {
    const throwing = { getItem: () => { throw new Error("blocked"); } };
    expect(loadBootTimingLog(throwing)).toEqual({ boots: [], resumes: [] });
    expect(loadBootTimingLog(undefined)).toEqual({ boots: [], resumes: [] });
  });

  it("formats one line per load and per resume for pasting", () => {
    const log = withResume(
      withBoot(withBoot(parseBootTimingLog(null), boot(1)), boot(2, { standalone: false, controlled: false, htmlFrom: "no_worker", readable: null, signedIn: null, hiddenBeforeReadable: true })),
      { at: 3, hiddenMs: 125_400 },
    );
    const text = formatBootTimingLog(log, (at) => `t${at}`);
    expect(text.split("\n")).toEqual([
      "Pier startup timing (ms from navigation start)",
      "when | mode | html from | kind | html first byte | html done | script | shown | signed in | readable",
      "t1 | home screen | network | navigate | 410 | 430 | 520 | 560 | 1180 | 1640",
      "t2 | browser | no_worker | navigate | 410 | 430 | 520 | 560 | - | never | went to background first",
      "",
      "Back to the foreground without a page load (seconds hidden)",
      "t3 | 125",
    ]);
  });

  it("counts only a bare loading notice as still loading", () => {
    expect(isLoadingNotice("Loading…")).toBe(true);
    expect(isLoadingNotice(" Loading... ")).toBe(true);
    expect(isLoadingNotice("Loading")).toBe(true);
    expect(isLoadingNotice("Loading the dataset is now complete.")).toBe(false);
    expect(isLoadingNotice("Load older activity")).toBe(false);
  });
});
