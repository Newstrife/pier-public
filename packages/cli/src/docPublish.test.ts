import { describe, expect, it } from "vitest";

import { UsageError, type Client } from "./api.ts";
import { docCommand } from "./doc.ts";

const fail = (): never => {
  throw new Error("not used");
};

function recording() {
  const sent: { method: string; path: string; body?: unknown }[] = [];
  const shown: string[] = [];
  const reply = <T>(method: string) => (path: string, body?: unknown): Promise<T> => {
    sent.push({ method, path, ...(body === undefined ? {} : { body }) });
    return Promise.resolve({ task: { ref: "T-3", waiting_note: "Publish the public preview drafts of 2 Docs." } } as T);
  };
  const client: Client = { get: fail, post: fail, patch: reply("PATCH"), put: fail, delete: fail, upload: fail, download: fail };
  return { sent, shown, context: { client, env: {}, show: <T>(response: T, asText: (response: T) => string) => void shown.push(asText(response)) } };
}

describe("pier doc publish", () => {
  it("asks in the Task for the Docs named, with why", async () => {
    const { sent, shown, context } = recording();
    await docCommand(context, ["publish", "d-12", "D-14", "--task", "t-3", "--why", "The first two articles"]);
    expect(sent).toEqual([
      {
        method: "PATCH",
        path: "/api/tasks/T-3",
        body: { status: "waiting", waiting_on: "approval", waiting_action: { kind: "publish_docs", docs: ["D-12", "D-14"] }, waiting_note: "The first two articles" },
      },
    ]);
    expect(shown[0]).toContain("T-3 waits for the owner");
  });

  it("needs a Task and Docs named as D-<n>", async () => {
    const { sent, context } = recording();
    for (const args of [["publish", "D-12"], ["publish", "--task", "T-3"], ["publish", "notes", "--task", "T-3"], ["publish", "D-12", "--task", "three"]]) {
      await expect(docCommand(context, args)).rejects.toBeInstanceOf(UsageError);
    }
    expect(sent).toEqual([]);
  });
});
