import { messageSize, tldrLine } from "@pier/shared/protocol";

import { parseMarkdown } from "./mention.ts";
import type { MdastNode } from "./pierRefs.ts";

// Keep the web fold independent of the server's writing rule. See T-493 for the sample behind these limits.
const FOLD_WIDTH = 4_000; // About 2,000 CJK characters.
const FOLD_LINES = 40;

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
 * A message with a TL;DR bypasses the channel height clamp. Only very long ones have a folded preview.
 * Keep link definitions with the preview so reference links in the summary still work.
 */
export function messageTldr(text: string): { readonly preview?: string } | undefined {
  const line = tldrLine(text);
  if (line === undefined) return undefined;
  const { width, lines } = messageSize(text);
  if (lines === 1 || (width <= FOLD_WIDTH && lines <= FOLD_LINES)) return {};

  const tree = parseMarkdown(text);
  const tldr = tldrSource(text, tree) ?? line;
  if (tldr === text.trim()) return {};
  const definitions = linkDefinitions(text, tree);
  return { preview: definitions.length === 0 ? tldr : `${tldr}\n\n${definitions.join("\n")}` };
}

/**
 * Run after remark-breaks. The first break outside a mark ends the summary, just as in tldrSource.
 * Wrap the inline nodes in place so lists, references and the attachment gallery stay in one Markdown tree.
 */
export function highlightTldr() {
  return (tree: MdastNode): void => {
    let block = tree.children?.[0];
    while (block?.type === "list" || block?.type === "listItem") block = block.children?.[0];
    if (block?.type !== "paragraph" && block?.type !== "heading") return;
    const items = block.children;
    if (!items?.length) return;
    const end = items.findIndex((item) => item.type === "break");
    const summary = items.splice(0, end === -1 ? items.length : end);
    items.unshift({ type: "strong", data: { hName: "b" }, children: summary });
  };
}
