/**
 * What the card over a reference tag shows (T-556): the Task's or Doc's title and status, the section a `D-n §k`
 * lands on, and the sender and first line of a message reference. It is read only when the card opens, through
 * the reader's own requests (`GET /api/tasks/:ref`, `GET /api/docs/:ref`, `GET .../messages?peek=true`), so it
 * shows nothing the reader could not open, and marks nothing read.
 */

import { parseRef, type MessageDto } from "@pier/shared/protocol";

import type { PierRefTag } from "./pierRefs.ts";

/** One message of a conversation: `seq` is its `conv_seq` there, a reply's number when the conversation is a thread. */
export interface PreviewMessage {
  readonly target: string;
  readonly seq: number;
  readonly reply: boolean;
}

export interface RefPreviewTarget {
  /** `T-42`: the Task, or the Task whose workroom holds `message`. */
  readonly task?: string | undefined;
  /** `D-12`: the Doc, or the Doc whose conversation holds `message`. */
  readonly doc?: string | undefined;
  readonly section?: string | undefined;
  readonly heading?: string | undefined;
  readonly message?: PreviewMessage | undefined;
}

/**
 * What to read for the card of `tag`; undefined when it has no card: a whole channel, whose name is all there is to
 * it, a mention (it has its own card), or a `dm:` reference the viewer is not one of the two of.
 */
export function refPreviewTarget(tag: PierRefTag, viewer: string | undefined): RefPreviewTarget | undefined {
  if (tag.kind === "mention" || tag.kind === "channel") return undefined;
  if (tag.kind === "doc" && tag.section !== undefined) {
    return { doc: tag.ref.split(" ")[0], section: tag.section, heading: tag.heading };
  }
  const ref = parseRef(tag.ref);
  if (ref === undefined) return undefined;
  switch (ref.kind) {
    case "task":
    case "doc": {
      const own = `${ref.kind === "task" ? "T" : "D"}-${ref.number}`;
      const message = ref.seq === undefined ? undefined : { target: own, seq: ref.seq, reply: false };
      return ref.kind === "task" ? { task: own, message } : { doc: own, message };
    }
    case "channel":
      if (ref.seq === undefined) return undefined;
      return {
        message:
          ref.reply === undefined
            ? { target: `#${ref.name}`, seq: ref.seq, reply: false }
            : { target: `#${ref.name}:${ref.seq}`, seq: ref.reply, reply: true },
      };
    case "dm": {
      const me = viewer?.trim().toLowerCase();
      const other = me === ref.first ? ref.second : me === ref.second ? ref.first : undefined;
      if (other === undefined) return undefined;
      return {
        message:
          ref.reply === undefined
            ? { target: `@${other}`, seq: ref.seq, reply: false }
            : { target: `@${other}:${ref.seq}`, seq: ref.reply, reply: true },
      };
    }
  }
}

/**
 * The message a card asked for, from a page read after `seq - 1`: the first one, only when it is message `seq` of
 * that conversation. A deleted or hidden message makes the page start at a later one, which is not it.
 */
export function previewedMessage(messages: readonly MessageDto[] | undefined, seq: number): MessageDto | undefined {
  const first = messages?.[0];
  return first !== undefined && first.conv_seq === seq ? first : undefined;
}

const PREVIEW_LINE_LENGTH = 120;

/** The first line of a message's text with something in it, without Markdown's block marks, cut to fit the card. */
export function previewLine(content: string): string {
  const line =
    content
      .split("\n")
      .map((each) => each.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+|TL;DR:\s*)/, "").trim())
      .find((each) => each !== "" && !/^(?:```|~~~)/.test(each)) ?? "";
  const chars = [...line];
  return chars.length <= PREVIEW_LINE_LENGTH ? line : `${chars.slice(0, PREVIEW_LINE_LENGTH - 1).join("").trimEnd()}…`;
}

/** The card's one answer for anything the reader cannot read: it tells a missing thing from a hidden one by nothing. */
export const REF_PREVIEW_UNAVAILABLE = "Not found, or not visible to you";
