import { describe, expect, it } from "vitest";

import { dmFoldLabel, foldDirectMessages } from "./dmFold.ts";

const rows = ["ada", "bo", "cy", "di"];
const unread = new Set(["cy"]);

describe("foldDirectMessages", () => {
  it("lists only rows that stay, in their order, while folded", () => {
    const fold = foldDirectMessages(rows, (row) => unread.has(row) || row === "di", false);
    expect(fold).toEqual({ shown: ["cy", "di"], hidden: ["ada", "bo"] });
    expect(dmFoldLabel(fold, false, rows.length)).toBe("2 more");
  });

  it("says Show all when nothing has something new", () => {
    const fold = foldDirectMessages(rows, () => false, false);
    expect(fold.shown).toEqual([]);
    expect(dmFoldLabel(fold, false, rows.length)).toBe("Show all 4");
  });

  it("needs no fold row when every row stays", () => {
    const fold = foldDirectMessages(rows, () => true, false);
    expect(dmFoldLabel(fold, false, rows.length)).toBeUndefined();
  });

  it("lists every row while unfolded and offers to fold back", () => {
    const fold = foldDirectMessages(rows, (row) => unread.has(row), true);
    expect(fold).toEqual({ shown: rows, hidden: [] });
    expect(dmFoldLabel(fold, true, rows.length)).toBe("Show fewer");
    expect(dmFoldLabel(foldDirectMessages([], () => false, true), true, 0)).toBeUndefined();
  });
});
