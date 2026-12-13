import { describe, expect, it } from "vitest";

import { changedPassage } from "./changedPassage.ts";

function compare(before: string, after: string, quote: string) {
  const start = before.indexOf(quote);
  expect(start).toBeGreaterThanOrEqual(0);
  return changedPassage(before, after, { start, end: start + quote.length });
}

describe("The passage around a changed quote", () => {
  it("includes both paragraphs of a partial quote, excluding edits separated by unchanged blocks", () => {
    const before = "On Monday.\n\nCheck after lunch.";
    const after = "On Wednesday.\n\nCheck before lunch.";
    expect(compare(`Intro.\n\n# Plan\n\n${before}\n\n# End\n\nDone.`, `# Plan\n\n${after}\n\n# End\n\nNext.`, "Monday.\n\nCheck after"))
      .toEqual({ before, after });
  });

  it("keeps unchanged quoted endpoints around an insertion or a whitespace-only change", () => {
    const before = "First.\n\nLast.";
    for (const after of ["First.\n\nMiddle.\n\nLast.", "First.\n\n\nLast."]) {
      expect(compare(`Hello.\n\n${before}\n\nBye.`, after, "st.\n\nLa")).toEqual({ before, after });
    }
    expect(compare("First.\r\n\r\nLast.", before, "First.\r\n")).toEqual({ before: "First.\r\n\r\n", after: "First.\n\n" });
  });

  it("compares an entire split or joined passage and an outright deletion", () => {
    const before = "Split this.";
    const after = "Split\n\nthis.";
    expect(compare(before, after, before)).toEqual({ before, after });
    expect(compare(after, before, "Split\n\nth")).toEqual({ before: after, after: before });
    expect(compare(before, "", "this")).toEqual({ before, after: "" });
  });

  it("uses list item and table row boundaries and keeps the original line endings", () => {
    const before = "- 等待\r\n- 复核";
    const after = "- 发布\r\n- 归档";
    expect(compare(`- 开始\r\n${before}\r\n- 完成`, `- 开始\r\n${after}\r\n- 完成`, "待\r\n- 复")).toEqual({ before, after });
    const table = "| Day | Time |\n|---|---|\n| Mon | 1 |\n| Tue | 2 |";
    expect(compare(table, table.replace("Mon", "Wed"), "Mon | 1")).toEqual({ before: "| Mon | 1 |", after: "| Wed | 1 |" });
  });
});
