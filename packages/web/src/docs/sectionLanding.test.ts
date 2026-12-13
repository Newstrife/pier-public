import { describe, expect, it } from "vitest";

import { landDocSection, sectionLandingNote, sectionNumberOf } from "./sectionLanding.ts";
import { extractDocOutline } from "./toc.ts";

/** D-1 after it grew: what `§8` meant when written is §15 now (tibo's check in T-556:8). */
const d1 = [
  "# D-1",
  "",
  ...Array.from({ length: 7 }, (_, index) => `## ${index}. Part ${index}\n\nText.\n`),
  "### S2.4 没有按时间或外部事件的唤醒",
  "",
  "Timed wakes.",
  "",
  ...Array.from({ length: 6 }, (_, index) => `## Later ${index}\n\nText.\n`),
  "## 8. 待 @alice 决定",
  "",
  "The decisions.",
  "",
  "## Same",
  "",
  "## Same",
  "",
  "## 2",
  "",
].join("\n");

const land = (section: string | undefined, title?: string) => {
  const { headings } = extractDocOutline(d1);
  return landDocSection(headings, d1, section, title);
};

describe("where a link to a Doc's section lands", () => {
  it("goes by the heading named when exactly one heading matches it, whatever its number is now", () => {
    const landing = land("§8", "8. 待");
    expect(landing).toMatchObject({ kind: "found", number: 15, heading: { text: "8. 待 @alice 决定" } });
    expect(sectionLandingNote(landing)).toBeUndefined();
    // The number alone still lands on what is §8 now.
    expect(land("§8")).toMatchObject({ kind: "found", number: 8, heading: { text: "S2.4 没有按时间或外部事件的唤醒" } });
    // A heading that is only a number is its text, not an outline number.
    expect(land("§1", "2")).toMatchObject({ kind: "found", number: 18 });
  });

  it("falls back to the number when the heading is gone or ambiguous, and says where the page is", () => {
    const missing = land("§8", "Removed");
    expect(missing).toMatchObject({ kind: "fallback", number: 8, reason: "missing" });
    expect(sectionLandingNote(missing)).toBe("“Removed” is not a heading here now; showing §8 “S2.4 没有按时间或外部事件的唤醒” instead.");
    const ambiguous = land("§2", "Same");
    expect(ambiguous).toMatchObject({ kind: "fallback", number: 2, reason: "ambiguous" });
    expect(sectionLandingNote(ambiguous)).toContain("matches more than one heading; showing §2");
  });

  it("claims no section when neither the heading nor the number names one", () => {
    const lost = land("§40", "Removed");
    expect(lost).toEqual({ kind: "lost", section: "§40", title: "Removed" });
    expect(sectionLandingNote(lost)).toBe("§40 “Removed” is not in this Doc now. Find it in the outline.");
    expect(sectionLandingNote(land("§40"))).toBe("§40 is not in this Doc now. Find it in the outline.");
    expect(land(undefined, "Removed")).toBeUndefined();
    expect(land("  ")).toBeUndefined();
  });

  it("still takes a heading's slug, as copied section links have", () => {
    expect(land("later-2")).toMatchObject({ kind: "found", number: 11 });
  });

  it("reads an outline number out of a section parameter", () => {
    expect(sectionNumberOf("§7")).toBe(7);
    expect(sectionNumberOf("§0")).toBeUndefined();
    expect(sectionNumberOf("scope")).toBeUndefined();
    expect(sectionNumberOf(undefined)).toBeUndefined();
  });
});
