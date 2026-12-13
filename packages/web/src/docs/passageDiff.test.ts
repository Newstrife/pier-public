import { expect, it } from "vitest";

import { passageDiff } from "./passageDiff.ts";

it("highlights the changed words and characters without losing spaces, newlines or formatting", () => {
  const before = "周一发布。\n\nCheck **after** lunch. 🫖";
  const after = "周三发布。\n\nCheck **before** lunch. 🫖";
  const parts = passageDiff(before, after);
  expect(parts.filter((part) => part.removed).map((part) => part.value)).toEqual(["一", "after"]);
  expect(parts.filter((part) => part.added).map((part) => part.value)).toEqual(["三", "before"]);
  expect(parts.filter((part) => !part.added).map((part) => part.value).join("")).toBe(before);
  expect(parts.filter((part) => !part.removed).map((part) => part.value).join("")).toBe(after);
});

it("keeps both passages when a rewrite exceeds the inline diff budget", () => {
  const before = "甲".repeat(500);
  const after = "乙".repeat(500);
  expect(passageDiff(before, after)).toEqual([{ value: before, removed: true }, { value: after, added: true }]);
});
