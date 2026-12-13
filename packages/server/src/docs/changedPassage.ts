import { splitBlocks, type Block } from "./blocks.ts";
import { matchBlocks } from "./merge.ts";

/** Preserve the source between blocks, including Markdown list markers and the gaps between paragraphs. */
function excerpt(source: string, blocks: readonly Block[], from: number, to: number, keepGap: boolean): string {
  if (from >= to) return "";
  const text = source.slice(blocks[from]?.start, blocks[to]?.start);
  return keepGap ? text : text.trimEnd();
}

/**
 * Use the same block alignment as a Doc merge. Keep every block the quote touched, including unchanged
 * endpoints. For a replaced endpoint, include the contiguous edit up to the nearest unchanged block.
 * This also handles a passage split into several paragraphs, joined into one, or deleted altogether.
 */
export function changedPassage(before: string, after: string, quote: { start: number; end: number }): { before: string; after: string } {
  const oldBlocks = splitBlocks(before);
  const newBlocks = splitBlocks(after);
  const match = matchBlocks(oldBlocks, newBlocks);
  let first = oldBlocks.findIndex((block) => block.end > quote.start);
  let last = oldBlocks.findLastIndex((block) => block.start < quote.end);
  if (first < 0 || last < first) return { before, after };

  // CLI quotes can include the final line break. The separator itself may be all that changed.
  const endBlock = oldBlocks[last]!;
  const keepGap = quote.end > endBlock.end - endBlock.after.length;
  while (first > 0 && match[first] === -1 && match[first - 1] === -1) first -= 1;
  while (last + 1 < match.length && match[last] === -1 && match[last + 1] === -1) last += 1;
  const from = match[first] === -1 ? (match[first - 1] ?? -1) + 1 : match[first]!;
  const to = match[last] === -1 ? match[last + 1] ?? newBlocks.length : match[last]! + 1;
  return {
    before: excerpt(before, oldBlocks, first, last + 1, keepGap),
    after: excerpt(after, newBlocks, from, to, keepGap),
  };
}
