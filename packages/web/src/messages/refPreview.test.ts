import { describe, expect, it } from "vitest";

import type { MessageDto } from "@pier/shared/protocol";

import { previewedMessage, previewLine, refPreviewTarget } from "./refPreview.ts";

const message = (conv_seq: number) => ({ conv_seq }) as MessageDto;

describe("the card over a reference tag (T-556)", () => {
  it("reads the Task or the Doc a reference names, and the message when it names one", () => {
    expect(refPreviewTarget({ kind: "task", ref: "T-42" }, "me")).toEqual({ task: "T-42", message: undefined });
    expect(refPreviewTarget({ kind: "task", ref: "T-42:5" }, "me")).toEqual({
      task: "T-42",
      message: { target: "T-42", seq: 5, reply: false },
    });
    expect(refPreviewTarget({ kind: "doc", ref: "D-12:3" }, "me")).toEqual({
      doc: "D-12",
      message: { target: "D-12", seq: 3, reply: false },
    });
    expect(refPreviewTarget({ kind: "doc", ref: "D-46 §7", section: "§7", heading: "4. 提议" }, "me")).toEqual({
      doc: "D-46",
      section: "§7",
      heading: "4. 提议",
    });
  });

  it("tells a channel's message from a reply in the thread under it", () => {
    expect(refPreviewTarget({ kind: "thread", ref: "#dev:12" }, "me")).toEqual({
      message: { target: "#dev", seq: 12, reply: false },
    });
    expect(refPreviewTarget({ kind: "thread", ref: "#dev:12:3" }, "me")).toEqual({
      message: { target: "#dev:12", seq: 3, reply: true },
    });
    expect(refPreviewTarget({ kind: "thread", ref: "dm:alice+bob:7" }, "Bob")).toEqual({
      message: { target: "@alice", seq: 7, reply: false },
    });
    expect(refPreviewTarget({ kind: "thread", ref: "dm:alice+bob:7:2" }, "alice")).toEqual({
      message: { target: "@bob:7", seq: 2, reply: true },
    });
  });

  it("has no card for a whole channel, a mention, or a direct conversation the reader is not in", () => {
    expect(refPreviewTarget({ kind: "channel", ref: "#dev" }, "me")).toBeUndefined();
    expect(refPreviewTarget({ kind: "mention", ref: "@bob", handle: "bob" }, "me")).toBeUndefined();
    expect(refPreviewTarget({ kind: "thread", ref: "dm:alice+bob:7" }, "carol")).toBeUndefined();
    expect(refPreviewTarget({ kind: "thread", ref: "dm:alice+bob:7" }, undefined)).toBeUndefined();
  });

  it("shows a message only when it is the one asked for, not the next one after a gap", () => {
    expect(previewedMessage([message(5)], 5)?.conv_seq).toBe(5);
    expect(previewedMessage([message(6)], 5)).toBeUndefined();
    expect(previewedMessage([], 5)).toBeUndefined();
    expect(previewedMessage(undefined, 5)).toBeUndefined();
  });

  it("shows the first line with text, without block marks, cut to fit", () => {
    expect(previewLine("\n\nTL;DR: Merge it.\n\nDetails")).toBe("Merge it.");
    expect(previewLine("## Plan\nText")).toBe("Plan");
    expect(previewLine("```ts\ncode\n```")).toBe("code");
    expect(previewLine("> quoted")).toBe("quoted");
    const long = "字".repeat(200);
    expect([...previewLine(long)]).toHaveLength(120);
    expect(previewLine(long).endsWith("…")).toBe(true);
  });
});
