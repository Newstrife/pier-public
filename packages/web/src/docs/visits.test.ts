import { expect, it } from "vitest";

import { DEFAULT_DOC_INDEX_FILTER } from "./docsIndex.ts";
import { returnRow } from "./visits.ts";

it("follows the original Doc across a reorder and falls back to its nearest neighbour after it leaves the filter", () => {
  const visit = { hash: "#/docs", filter: DEFAULT_DOC_INDEX_FILTER, index: 1, ref: "D-2", scrollTop: 450 };
  expect(returnRow(visit, ["D-2", "D-3", "D-1"])).toBe("D-2");
  expect(returnRow(visit, ["D-1", "D-3"])).toBe("D-3");
  expect(returnRow(visit, ["D-1"])).toBe("D-1");
  expect(returnRow(visit, [])).toBeUndefined();
});
