import { describe, expect, it } from "vitest";

import { idleDefaultNote, parseIdleMinutes } from "./idleStop.ts";

describe("a computer's idle limit", () => {
  it("distinguishes a cleared override, a disabled timer and a duration", () => {
    expect(parseIdleMinutes(" ")).toBeNull();
    expect(parseIdleMinutes("0")).toBe(0);
    expect(parseIdleMinutes(" 15 ")).toBe(15);
    expect(parseIdleMinutes("10080")).toBe(10080);
    for (const bad of ["-1", "2.5", "1e2", "10081", "NaN"]) expect(parseIdleMinutes(bad)).toBeUndefined();
  });

  it("never presents an unknown default as an effective timer", () => {
    const computer = { online: true, idle_stop_minutes: 15 };
    expect(idleDefaultNote({ online: true })).toContain("Update the server");
    expect(idleDefaultNote(computer)).toContain("Update the daemon");
    expect(idleDefaultNote({ ...computer, online: false })).toContain("Offline");
    expect(idleDefaultNote({ ...computer, default_idle_stop_minutes: 0 })).toContain("stay open");
    expect(idleDefaultNote({ ...computer, default_idle_stop_minutes: 1.5 })).toContain("1.5 minutes");
  });
});
