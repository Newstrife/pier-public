import { describe, expect, it } from "vitest";

import { alreadyShown, chatKey, chatPlacement, chatUnread, chatView, detailParent, keptChatKey, restoreChat, sameChat, streamAddress } from "./keptChat.ts";

const parentId = "12c03f79-92af-4378-81b6-45c5d8f7f193";
const otherId = "c540ae59-00f9-4a2e-83ab-9093837e15fe";
const stream = { parent: "#one", parentId, minimized: false };
const thread = { ...stream, seq: 7, threadId: otherId };
const renamed = { id: parentId, name: "two", target: "#two", former_names: ["one"], kind: "channel", member: true } as const;
const dm = { parent: "@sam", parentId };

describe("Keeping one chat open", () => {
  it("stores only a per-account choice and rejects invalid state", () => {
    expect(keptChatKey("alice")).not.toBe(keptChatKey("bob"));
    expect(restoreChat(JSON.stringify(thread))).toEqual(thread);
    const newDm = { parent: dm.parent, minimized: true };
    expect(restoreChat(JSON.stringify(newDm))).toEqual(newDm);
    for (const invalid of [null, "{}", "[", "null", JSON.stringify({ ...stream, parentId: "wrong" }),
      JSON.stringify({ ...newDm, seq: 1 }), JSON.stringify({ ...thread, seq: -1 })]) {
      expect(restoreChat(invalid)).toBeUndefined();
    }
  });

  it("restores a standalone thread by UUID and recognizes its display route", () => {
    for (const parent of ["#one", "@sam", parentId]) {
      const address = streamAddress({ kind: "thread", target: parent + ":7", id: otherId, name: null });
      expect(address).toMatchObject({ parent, seq: 7, threadId: otherId });
      const chat = { ...address, minimized: true };
      expect(restoreChat(JSON.stringify(chat))).toEqual(chat);
      expect(chatKey(chat)).toBe(otherId);
      expect(sameChat(chat, thread)).toBe(true);
      expect(alreadyShown(chat, "#/board?pane=%2Ft%2F" + otherId, [])).toBe(true);
    }
    const address = streamAddress({ kind: "thread", target: "#one:7", id: otherId, name: null });
    expect(alreadyShown(address, "#/c/two%3A7", [renamed])).toBe(true);
    expect(sameChat(address, { ...thread, threadId: parentId })).toBe(false);
  });

  it("uses one composer across aliases, direct links and details without merging a thread with its parent", () => {
    expect(chatKey(thread)).toBe(parentId + ":7");
    expect(sameChat(thread, { ...thread, parent: "#two" })).toBe(true);
    expect(sameChat(stream, thread)).toBe(false);
    expect(sameChat(dm, { parent: dm.parent })).toBe(true);
    for (const hash of ["#/c/one%3A7", "#/c/two%3A7", "#/t/" + otherId, "#/t/" + parentId + "%3A7", "#/board?pane=%2Fc%2Ftwo%253A7"]) {
      expect(alreadyShown(thread, hash, [renamed])).toBe(true);
    }
    expect(alreadyShown(thread, "#/c/one", [renamed])).toBe(false);
    expect(alreadyShown(stream, "#/c/two%3A7", [renamed])).toBe(true);
    expect(alreadyShown(dm, "#/dm/sam?details=1", [])).toBe(true);
    expect(alreadyShown({ ...dm, seq: 1 }, "#/dm/sam%3A2", [])).toBe(false);
  });

  it("never follows a replacement channel into its draft or its unread badge", () => {
    const replacement = { ...renamed, name: "one", target: "#one", id: otherId };
    expect(detailParent("#two", stream, [renamed])).toBe(parentId);
    expect(detailParent("#one", stream, [replacement])).toBe("#one");
    expect(detailParent("#two", thread, [renamed])).toBe("#two");
    expect(chatView(stream, [renamed]).target).toBe("#two");
    expect(chatView(stream, [replacement])).toMatchObject({ unavailable: true, target: parentId });
    expect(alreadyShown(stream, "#/c/one", [replacement])).toBe(false);
    const entry = { conversation: replacement, unread: 3, unread_capped: false, mentioned: true, last_chat_at: null };
    expect(chatUnread(stream, "#one", [entry])).toBeUndefined();
    expect(chatUnread({ ...stream, parentId: otherId }, "#one", [entry])).toEqual(entry);
  });

  it("fits the window between the sidebar and the detail or reduces it to a button", () => {
    expect(chatPlacement(1366, 830, 240, 848, 830)).toEqual({ right: 534, bottom: 16, compact: false });
    expect(chatPlacement(1366, 830, 240, 648, 760)).toEqual({ right: 734, bottom: 86, compact: false });
    expect(chatPlacement(1366, 830, 240, 647, 830).compact).toBe(true);
    expect(chatPlacement(1366, 830, 240, 560, 830).compact).toBe(true);
    expect(chatPlacement(390, 844, 0, 390, 844).compact).toBe(true);
  });
});
