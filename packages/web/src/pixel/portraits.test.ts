import { readFileSync } from "node:fs";

import { CAT_PORTRAITS, HUMAN_PORTRAITS } from "@pier/shared/protocol";
import { describe, expect, it } from "vitest";

import { PORTRAIT_NAMES } from "./portraitNames.ts";
import { portraitFor } from "./portraits.ts";

describe("fixed portraits", () => {
  it("ships twelve different drawings per group with labels and an offline style for each", () => {
    const css = readFileSync(new URL("./portraits.css", import.meta.url), "utf8");
    expect(CAT_PORTRAITS).toHaveLength(12);
    expect(HUMAN_PORTRAITS).toHaveLength(12);
    const drawings = [...CAT_PORTRAITS, ...HUMAN_PORTRAITS].map((id) => {
      const file = `./portraits/${id.slice(5)}.svg`;
      expect(css).toContain(`[data-portrait="${id}"] { background-image: url("${file}?inline"); }`);
      expect(PORTRAIT_NAMES[id]).toBeTruthy();
      return readFileSync(new URL(file, import.meta.url), "utf8");
    });
    expect(new Set(drawings).size).toBe(24);
  });

  it("uses the same crew as the website and assigns newcomers a stable cat", () => {
    expect(portraitFor("pixel-pier", "you", false)).toBe("pier:blue-cap");
    for (const handle of ["pick", "bighead", "tibo", "scout"]) {
      expect(portraitFor("pixel-pier", handle, true)).toBe(`pier:${handle}`);
    }
    const cats = new Set(Array.from({ length: 100 }, (_, i) => portraitFor("pixel-pier", `new-${i}`, true)));
    expect(cats).toEqual(new Set(CAT_PORTRAITS));
    expect(portraitFor("pixel-pier", "new-1", true)).toBe(portraitFor("pixel-pier", "new-1", true, null));
  });

  it("keeps an explicit portrait in both themes, with legacy rendering only in Letterpress", () => {
    for (const theme of ["letterpress", "pixel-pier"] as const) {
      for (const id of HUMAN_PORTRAITS) expect(portraitFor(theme, "ada", false, id)).toBe(id);
      for (const id of CAT_PORTRAITS) expect(portraitFor(theme, "pick", true, id)).toBe(id);
    }
    for (const old of [undefined, null, "old choice", "pier:pick", "toString"]) {
      expect(portraitFor("letterpress", "ada", false, old)).toBeUndefined();
      expect(portraitFor("pixel-pier", "ada", false, old)).toBe("pier:blue-cap");
    }
    expect(portraitFor("pixel-pier", "pick", true, "pier:yellow-hat")).toBe("pier:pick");
  });
});
