import { describe, expect, it } from "vitest";

import { boardColumnClasses, boardColumnLayout } from "./boardColumnClasses.ts";

describe("boardColumnLayout", () => {
  it("shrinks an empty column to a rail, but keeps a lone column and one with a note whole", () => {
    expect(boardColumnLayout({ id: "waiting", singleColumn: false, empty: false, hasNote: false })).toBe("full");
    expect(boardColumnLayout({ id: "waiting", singleColumn: false, empty: true, hasNote: false })).toBe("rail");
    // Closed filtered to 0 still says only the newest closed Tasks were loaded: a rail would hide that.
    expect(boardColumnLayout({ id: "waiting", singleColumn: false, empty: true, hasNote: true })).toBe("full");
    expect(boardColumnLayout({ id: "waiting", singleColumn: true, empty: true, hasNote: false })).toBe("single");
  });

  it("draws Backlog and Closed compact when they have cards, and like any other column otherwise", () => {
    expect(boardColumnLayout({ id: "backlog", singleColumn: false, empty: false, hasNote: false })).toBe("compact");
    expect(boardColumnLayout({ id: "closed", singleColumn: false, empty: false, hasNote: true })).toBe("compact");
    expect(boardColumnLayout({ id: "closed", singleColumn: false, empty: true, hasNote: true })).toBe("compact");
    expect(boardColumnLayout({ id: "backlog", singleColumn: false, empty: true, hasNote: false })).toBe("rail");
    expect(boardColumnLayout({ id: "closed", singleColumn: true, empty: false, hasNote: false })).toBe("single");
    expect(boardColumnClasses("compact", "backlog", false).section).toBe(boardColumnClasses("full", "running", false).section);
  });

  it("gives Waiting more room on wide screens and snaps a stack as one column on phones", () => {
    const full = boardColumnClasses("full", "waiting", false);
    expect(full.section).toContain("100vw-3.5rem");
    expect(full.section).toContain("lg:min-w-60");
    expect(full.section).toContain("lg:grow-[1.28]");
    expect(boardColumnClasses("rail", "todo", false).list).toBe("hidden");
    expect(boardColumnClasses("full", "running", true).section).not.toContain("snap-start");
    expect(boardColumnClasses("full", "unattended", true).section).toContain("w-full");
    expect(boardColumnClasses("single", "requests", false).section).toContain("w-full");
  });

  it("rounds the first and last card like the list, except under the note that squares Unattended's top", () => {
    const top = "[&>li:first-child>div]:rounded-t-[calc(var(--radius-lg)-1px)]";
    const bottom = "[&>li:last-child>div]:rounded-b-[calc(var(--radius-lg)-1px)]";
    for (const id of ["requests", "running", "waiting"] as const) {
      const { list } = boardColumnClasses("full", id, false);
      expect(list).toContain("rounded-lg");
      expect(list).toContain(top);
      expect(list).toContain(bottom);
    }
    // An empty list is a dashed outline, the same in every column, Waiting on you included.
    expect(boardColumnClasses("full", "requests", false, true).list).toContain("border-dashed");
    expect(boardColumnClasses("full", "requests", false, true).list).not.toContain("bg-signal");
    const unattended = boardColumnClasses("full", "unattended", false).list;
    expect(unattended).toContain(bottom);
    expect(unattended).not.toContain(top);
  });
});
