import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { pushTargetFromPath, pushTargetOf, pushTargetPath } from "../pushTarget.ts";
import { placeFromHash } from "../routes.ts";
import { resolveNotification } from "../ui/NotificationTarget.tsx";
import { notificationPath, PRIVATE_PUSH_TITLE, showPush } from "./pushHooks.ts";

const actorId = "00000000-0000-4000-a000-000000000001";
const conversation = "00000000-0000-4000-a000-0000000000c1";
const payload = { actorId, ref: "T-17", installation: "one", badge: 2, title: "Request", body: "Review?" };
const message = { actorId, open: { kind: "message", conversation, seq: 7 }, installation: "one", badge: 3, title: "@keel · DM", body: "Hi" } as const;
const docComment = { actorId, open: { kind: "doc_comment", doc: "D-12", comment: 4 }, installation: "one", badge: 1, title: "@keel replied to your comment · D-12", body: "Yes" } as const;
const binding = (preview: boolean) => ({ actorId, installation: "one", sessionFingerprint: "current", preview });
const me = { id: actorId, kind: "human", role: "member", handle: "jo" } as const;

function scope() {
  const showNotification = vi.fn(async () => {});
  const setAppBadge = vi.fn(async () => {});
  return { showNotification, setAppBadge, sw: { registration: { showNotification }, navigator: { setAppBadge, clearAppBadge: vi.fn() }, clients: { openWindow: vi.fn(), matchAll: vi.fn() }, addEventListener: vi.fn() } };
}

function api() {
  return {
    me: async () => ({ actor: me }),
    task: vi.fn().mockResolvedValue({ task: { ref: "T-17" } }),
    messages: vi.fn().mockResolvedValue({ conversation: { target: "#ops:12" }, messages: [], last_seq: 9, last_read_seq: 0 }),
  };
}

describe("device notifications", () => {
  it("suppresses a signed-out installation and applies the device's latest preview choice", async () => {
    const { sw, showNotification, setAppBadge } = scope();
    await showPush(sw, payload, undefined);
    expect(showNotification).not.toHaveBeenCalled();
    await showPush(sw, payload, binding(false));
    expect(showNotification).toHaveBeenCalledWith(PRIVATE_PUSH_TITLE, { tag: "pier-task-T-17", data: { actorId, ref: "T-17" } });
    expect(setAppBadge).toHaveBeenCalledWith(2);
  });

  it("shows a message or a Doc comment with one notification per conversation or Doc, apart from a Task's question", async () => {
    const { sw, showNotification } = scope();
    await showPush(sw, message, binding(true));
    await showPush(sw, docComment, binding(true));
    await showPush(sw, payload, binding(true));
    expect(showNotification.mock.calls).toEqual([
      ["@keel · DM", { body: "Hi", tag: `pier-conv-${conversation}`, data: { actorId, open: message.open } }],
      ["@keel replied to your comment · D-12", { body: "Yes", tag: "pier-doc-D-12", data: { actorId, open: docComment.open } }],
      ["Request", { body: "Review?", tag: "pier-task-T-17", data: { actorId, ref: "T-17" } }],
    ]);
  });

  it("shows a push it cannot place without its text, for this installation's person only", async () => {
    const { sw, showNotification } = scope();
    const unknown = { ...message, open: { kind: "reaction", conversation, seq: 7 } } as unknown as typeof message;
    await showPush(sw, { ...unknown, installation: "two" }, binding(true));
    await showPush(sw, { ...unknown, actorId: "00000000-0000-4000-a000-000000000002" }, binding(true));
    expect(showNotification).not.toHaveBeenCalled();
    await showPush(sw, unknown, binding(true));
    await showPush(sw, { ...payload, ref: "//other.example" }, binding(true));
    expect(showNotification.mock.calls).toEqual([
      [PRIVATE_PUSH_TITLE, { tag: "pier", data: { actorId } }],
      [PRIVATE_PUSH_TITLE, { tag: "pier", data: { actorId } }],
    ]);
    expect(notificationPath({ actorId })).toBe("/#/inbox");
  });

  it("round-trips each target through the notification's path and the page's route", () => {
    for (const data of [payload, message, docComment]) {
      const target = pushTargetOf(data);
      expect(target).toBeDefined();
      const path = notificationPath(data);
      expect(path).toBe(`/#/push/${actorId}/${pushTargetPath(target!)}`);
      expect(placeFromHash(path.slice(1))).toEqual({ kind: "push", actorId, target });
    }
    expect(notificationPath(message)).toBe(`/#/push/${actorId}/m/${conversation}/7`);
    expect(notificationPath(docComment)).toBe(`/#/push/${actorId}/D-12/c/4`);
    for (const path of ["m/not-a-uuid/7", `m/${conversation}/0`, "D-12/c/x", "D-12/4", "T-0", `m/${conversation}/7/8`]) {
      expect(pushTargetFromPath(path)).toBeUndefined();
      expect(placeFromHash(`#/push/${actorId}/${path}`)).toEqual({ kind: "activity" });
    }
  });

  it("keeps notification clicks on this instance and authenticates an old target before displaying it", async () => {
    expect(notificationPath(payload)).toBe(`/#/push/${actorId}/T-17`);
    expect(notificationPath({ ...payload, ref: "//other.example" })).toBe("/#/inbox");
    const client = api();
    const task = { kind: "task", ref: "T-17" } as const;
    expect(await resolveNotification(client, "another", task)).toEqual({ hash: "#/inbox" });
    expect(client.task).not.toHaveBeenCalled();
    expect(await resolveNotification(client, actorId, task)).toEqual({ hash: "#/board?task=T-17" });
    client.task.mockRejectedValue(new ApiError(404, "TASK_NOT_FOUND", "No longer visible"));
    expect(await resolveNotification(client, actorId, task)).toEqual({ hash: "#/inbox" });
    const signedOut = new ApiError(401, "UNAUTHENTICATED", "Sign in again.");
    await expect(resolveNotification({ ...client, me: async () => { throw signedOut; } }, actorId, task)).rejects.toBe(signedOut);
  });

  it("opens a message by its conversation's id at its number, and a Doc comment on the Doc page", async () => {
    const client = api();
    const open = { kind: "message", conversation, seq: 7 } as const;
    expect(await resolveNotification(client, actorId, open)).toEqual({ hash: "#/c/ops%3A12?m=7" });
    expect(client.messages).toHaveBeenCalledWith(conversation, { after: 6, limit: 1 });
    client.messages.mockRejectedValue(new ApiError(404, "CONVERSATION_NOT_FOUND", "Gone"));
    expect(await resolveNotification(client, actorId, open)).toEqual({ hash: "#/inbox" });
    expect(await resolveNotification(client, actorId, { kind: "doc_comment", doc: "D-12", comment: 4 })).toEqual({
      hash: "#/d/D-12",
      state: { activityComments: "D-12", fromActivity: "#/inbox", comment: 4 },
    });
    expect(await resolveNotification(client, "another", { kind: "doc_comment", doc: "D-12", comment: 4 })).toEqual({ hash: "#/inbox" });
  });
});
