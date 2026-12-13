import { createHash } from "node:crypto";

import { refsInMarkdown } from "@pier/shared/protocol";

import { parseMarkdown } from "../messages/mentions.ts";

interface Occurrence {
  readonly line: number;
  readonly text: string;
}

/**
 * Only the Markdown walk depends on the text alone. Keep its results in order, including repeated
 * references on a line. Each reader still supplies the visible texts and the forms to match (T-373).
 */
export function createMarkdownRefCache(maxTexts: number, maxRefs: number) {
  const entries = new Map<string, readonly Occurrence[]>();
  let count = 0;

  return (content: string): readonly Occurrence[] => {
    const key = createHash("sha256").update(content, "utf16le").digest("hex");
    const hit = entries.get(key);
    if (hit !== undefined) {
      entries.delete(key);
      entries.set(key, hit);
      return hit;
    }

    const found = refsInMarkdown(parseMarkdown(content));
    if (maxTexts <= 0 || found.length > maxRefs) return found;

    // The grammar bounds the length of each match. Copy it so a substring cannot retain a whole Doc.
    const refs = found.map(({ line, text }) => ({ line, text: Buffer.from(text).toString() }));
    for (const [oldest, previous] of entries) {
      if (entries.size < maxTexts && count + refs.length <= maxRefs) break;
      entries.delete(oldest);
      count -= previous.length;
    }
    entries.set(key, refs);
    count += refs.length;
    return refs;
  };
}

/**
 * The one cache every reader of references shares: `GET /api/refs` and `GET /api/links` often read the same texts (a
 * Task's brief is a chat message), so each is parsed once. Only the parse is shared; what a reader may see is still
 * decided per reader and per relation (D-91 §6). Bound both the number of texts and the total number of matches.
 */
export const markdownRefs = createMarkdownRefCache(2_048, 16_384);
