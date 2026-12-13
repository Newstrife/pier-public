import { diffWordsWithSpace } from "diff";

interface Part {
  readonly value: string;
  readonly added?: boolean;
  readonly removed?: boolean;
}

/** Preserve both Markdown sources exactly. Bound the work for a large rewrite on the browser's main thread. */
export function passageDiff(before: string, after: string): readonly Part[] {
  const parts = diffWordsWithSpace(before, after, { maxEditLength: 256 });
  return parts ?? [{ value: before, removed: true }, { value: after, added: true }];
}
