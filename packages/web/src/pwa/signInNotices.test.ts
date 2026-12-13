import { describe, expect, it } from "vitest";

import { offersPushResume, renewalDaysLeft, renewalNotice } from "./signInNotices.ts";

const DAY = 24 * 60 * 60 * 1_000;
const now = Date.parse("2026-12-13T10:00:00Z");
const at = (ms: number) => new Date(now + ms).toISOString();

describe("renewalDaysLeft", () => {
  it("is silent until seven days are left, and when the end is unknown or past", () => {
    expect(renewalDaysLeft(at(30 * DAY), now)).toBeUndefined();
    expect(renewalDaysLeft(at(7 * DAY + 1_000), now)).toBeUndefined();
    expect(renewalDaysLeft(undefined, now)).toBeUndefined();
    expect(renewalDaysLeft("not a date", now)).toBeUndefined();
    expect(renewalDaysLeft(at(-1_000), now)).toBeUndefined();
  });

  it("counts whole days left, rounded up", () => {
    expect(renewalDaysLeft(at(7 * DAY), now)).toBe(7);
    expect(renewalDaysLeft(at(2 * DAY + 1_000), now)).toBe(3);
    expect(renewalDaysLeft(at(60_000), now)).toBe(1);
  });
});

describe("renewalNotice", () => {
  it("names notifications only when they are on here", () => {
    expect(renewalNotice(3, true)).toBe("Your sign-in on this device ends in 3 days. Notifications here stop then.");
    expect(renewalNotice(3, false)).toBe("Your sign-in on this device ends in 3 days.");
    expect(renewalNotice(1, false)).toBe("Your sign-in on this device ends within a day.");
  });
});

describe("offersPushResume", () => {
  const context = { actorId: "a", supported: true, enabled: false, permission: "granted" as const };
  const resume = { actorId: "a", preview: true };

  it("offers notifications back to the same person when they are off and not blocked", () => {
    expect(offersPushResume(resume, context)).toBe(true);
    expect(offersPushResume(resume, { ...context, permission: "default" })).toBe(true);
  });

  it("does not offer them to another person, without a record, when on, unsupported or blocked", () => {
    expect(offersPushResume(resume, { ...context, actorId: "b" })).toBe(false);
    expect(offersPushResume(undefined, context)).toBe(false);
    expect(offersPushResume(resume, { ...context, enabled: true })).toBe(false);
    expect(offersPushResume(resume, { ...context, supported: false })).toBe(false);
    expect(offersPushResume(resume, { ...context, permission: "denied" })).toBe(false);
  });
});
