import { afterEach, describe, expect, it, vi } from "vitest";

import * as markdown from "../messages/mentions.ts";
import { createMarkdownRefCache } from "./markdownRefs.ts";
import { linesReferring } from "./refs.ts";

describe("reusing the references parsed from a text", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("skips an unrelated prefix and parses the line once for all its references", () => {
    const parse = vi.spyOn(markdown, "parseMarkdown");
    const text = "D-40 和 T-7";
    const row = { line: 1, whole: text, text };
    expect(linesReferring(text, new Set(["D-4"]))).toEqual([]);
    expect(parse).not.toHaveBeenCalled();
    expect(linesReferring(text, new Set(["D-40"]))).toEqual([row]);
    expect(linesReferring(text, new Set(["T-7"]))).toEqual([row]);
    expect(linesReferring(text, new Set(["D-40", "T-7"]))).toEqual([row]);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it("keeps the references outside code even when the first query finds none", () => {
    const text = "`D-4`\nT&#45;7";
    expect(linesReferring(text, new Set(["D-4"]))).toEqual([]);
    expect(linesReferring(text, new Set(["T-7"]))).toEqual([{ line: 2, whole: "T&#45;7", text: "T&#45;7" }]);
    expect(linesReferring(text.replace("T&#45;7", "`T-7`"), new Set(["T-7"]))).toEqual([]);
  });

  it("reuses even empty parses and evicts the least recently used text", () => {
    const refs = createMarkdownRefCache(2, 10);
    const empty = refs("`T-1`");
    const first = refs("T-1");
    expect(empty).toEqual([]);
    expect(refs("`T-1`")).toBe(empty);
    refs("T-2");
    expect(refs("`T-1`")).toBe(empty);
    expect(refs("T-1")).not.toBe(first);
  });

  it("counts all occurrences against the budget and skips an oversized result without evicting anything", () => {
    const refs = createMarkdownRefCache(10, 3);
    const one = refs("T-1");
    const two = refs("T-2");
    const three = refs("T-3 T-3 T-3");
    expect(refs("T-3 T-3 T-3")).toBe(three);
    const large = "D-4 D-4 D-4 D-4";
    const skipped = refs(large);
    expect(skipped).toHaveLength(4);
    expect(refs(large)).not.toBe(skipped);
    expect(refs("T-3 T-3 T-3")).toBe(three);
    expect(refs("T-1")).not.toBe(one);
    expect(refs("T-2")).not.toBe(two);
  });
});
