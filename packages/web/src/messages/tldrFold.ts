import { isLongMessage, messageSize, tldrLine } from "@pier/shared/protocol";

import { parseMarkdown } from "./mention.ts";

interface Node {
  readonly type: string;
  readonly children?: readonly Node[];
  readonly position?: { readonly start: { readonly offset?: number }; readonly end: { readonly offset?: number } };
}

/**
 * The message's link reference definitions (`[pr]: https://…`) as written, in order: what makes `[text][pr]` a link.
 * Taken from the parsed Markdown, so that a definition shown inside a code block is not one.
 */
function linkDefinitions(text: string, tree: Node): string[] {
  const found: string[] = [];
  const visit = (node: Node): void => {
    const { start, end } = node.position ?? { start: {}, end: {} };
    if (node.type === "definition" && start.offset !== undefined && end.offset !== undefined) {
      found.push(text.slice(start.offset, end.offset));
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return found;
}

/** Inline nodes that are plain text, which a line break may split without leaving a mark open. */
const PLAIN = new Set(["text", "break"]);

/**
 * The TL;DR as written (T-416): its line, and the lines after it in the same paragraph as far as Markdown opened
 * on that line reaches, such as `**` or a code span that closes on the next line. Not the whole paragraph: the page
 * shows a single line break as one, so lines written one under another without a blank line are one paragraph.
 * Undefined when the line does not start a paragraph or heading, alone or in a list item.
 */
function tldrSource(text: string, tree: Node): string | undefined {
  const first = tree.children?.[0];
  let block = first;
  while (block !== undefined && (block.type === "list" || block.type === "listItem")) block = block.children?.[0];
  const start = first?.position?.start.offset;
  if (start === undefined || (block?.type !== "paragraph" && block?.type !== "heading")) return undefined;
  const marks: { readonly from: number; readonly to: number }[] = [];
  const collect = (node: Node): void => {
    for (const child of node.children ?? []) {
      const { start: from, end: to } = child.position ?? { start: {}, end: {} };
      if (!PLAIN.has(child.type) && from.offset !== undefined && to.offset !== undefined) {
        marks.push({ from: from.offset, to: to.offset });
      }
      collect(child);
    }
  };
  collect(block);
  const lineEnd = (offset: number): number => {
    const at = text.indexOf("\n", offset);
    return at === -1 ? text.length : at;
  };
  let end = lineEnd(start);
  // Markdown that opens before the cut and closes after it moves the cut to the end of the line where it closes.
  for (let moved = true; moved; ) {
    moved = false;
    for (const { from, to } of marks) {
      if (from < end && to > end) {
        end = lineEnd(to);
        moved = true;
      }
    }
  }
  return text.slice(start, end).trim();
}

/**
 * What a long message is folded to (T-241): its TL;DR line, by the same rule by which the server asks agents for one,
 * carried on to the lines that close Markdown opened on it (T-416), with the message's link definitions so that a
 * reference link in it still works. Undefined for a short message, or one that does not start with a TL;DR line.
 */
export function foldedTldr(text: string): string | undefined {
  const line = isLongMessage(messageSize(text)) ? tldrLine(text) : undefined;
  if (line === undefined) return undefined;
  const tree = parseMarkdown(text);
  const tldr = tldrSource(text, tree) ?? line;
  const definitions = linkDefinitions(text, tree);
  return definitions.length === 0 ? tldr : `${tldr}\n\n${definitions.join("\n")}`;
}
