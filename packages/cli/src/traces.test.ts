import type { MessageTraceResponse, WakeTraceDto, WakeTracesResponse } from "@pier/shared/protocol";
import { describe, expect, it } from "vitest";

import { UsageError, type Client } from "./api.ts";
import { debugCommand } from "./debug.ts";

const fail = (): never => {
  throw new Error("not used");
};
const MESSAGE_ID = "5e000000-0000-4000-8000-000000000010";
const RUN_ID = "5e000000-0000-4000-8000-000000000020";

const record = (values: Partial<WakeTraceDto>): WakeTraceDto => ({
  id: "t",
  at: "2026-12-12T14:44:03.120Z",
  step: "waiting",
  reason: null,
  agent_handle: "scout",
  conversation_id: "c",
  conversation_target: "#dev",
  run_id: null,
  delivery_seq: null,
  turn_seq: null,
  source_message_ids: [MESSAGE_ID],
  detail: {},
  ...values,
});

function server(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const shown: string[] = [];
  const client: Client = {
    get: <T>(path: string): Promise<T> => {
      asked.push(path);
      const key = Object.keys(answers).find((prefix) => path.startsWith(prefix));
      return key === undefined ? Promise.reject(new Error(`no answer for ${path}`)) : Promise.resolve(answers[key] as T);
    },
    post: fail,
    put: fail,
    delete: fail,
    upload: fail,
    download: fail,
    patch: fail,
  };
  const show = <T>(response: T, asText: (response: T) => string): void => {
    shown.push(asText(response));
  };
  return { asked, shown, context: { client, show, env: {}, print: (text: string) => shown.push(text) } };
}

describe("pier debug trace (T-408)", () => {
  it("finds the message through the references, which read nothing as read, and shows what it led to", async () => {
    const trace: MessageTraceResponse = {
      message: { id: MESSAGE_ID, conversation_id: "c", conv_seq: 12 },
      traces: [
        record({ step: "waiting", reason: "no_slot", detail: { runtime: "claude" } }),
        record({ at: "2026-12-12T14:45:00.000Z", step: "run_started", run_id: RUN_ID, delivery_seq: 3, detail: { from_human: true, wake_depth: 0 } }),
        record({ at: "2026-12-12T14:46:10.000Z", step: "turn_end", reason: "ok", run_id: RUN_ID, turn_seq: 1, source_message_ids: [] }),
      ],
    };
    const { asked, shown, context } = server({ "/api/refs?": { ref: "#dev:12", message: { id: MESSAGE_ID } }, [`/api/debug/messages/${MESSAGE_ID}/trace`]: trace });

    expect(await debugCommand(context, ["trace", "#dev:12"])).toBe(0);
    expect(asked).toEqual(["/api/refs?ref=%23dev%3A12&offset=0&limit=1", `/api/debug/messages/${MESSAGE_ID}/trace`]);
    expect(shown[0]?.split("\n").slice(0, 4)).toEqual([
      "What #dev:12 led to, oldest first (UTC):",
      "2026-12-12 14:44:03  @scout  waiting no_slot  #dev  runtime=claude",
      `2026-12-12 14:45:00  @scout  run_started  #dev  run ${RUN_ID}  delivery 3  from_human=true wake_depth=0`,
      `2026-12-12 14:46:10  @scout  turn_end ok turn 1  #dev  run ${RUN_ID}`,
    ]);
  });

  it("says that no record does not mean nobody was woken", async () => {
    const { shown, context } = server({
      "/api/refs?": { ref: "T-42:5", message: { id: MESSAGE_ID } },
      "/api/debug/messages/": { message: { id: MESSAGE_ID, conversation_id: "c", conv_seq: 5 }, traces: [] },
    });
    await debugCommand(context, ["trace", "T-42:5"]);
    expect(shown[0]).toMatch(/^Nothing was recorded of T-42:5\. Records are kept for 7 days, .* no record does not mean nobody was woken\./);
  });

  it("lists the latest records by agent or Run, and says how to go further back", async () => {
    const list: WakeTracesResponse = { traces: [record({ step: "not_woken", reason: "hop_limit", detail: { hop: 4, limit: 4 } })], next_before: "2026-12-12T14:44:03.120Z_7" };
    const { asked, shown, context } = server({ "/api/debug/traces?": list });

    await debugCommand(context, ["trace", "--agent", "@scout", "--limit", "5"]);
    await debugCommand(context, ["trace", "--run", RUN_ID]);
    expect(asked).toEqual(["/api/debug/traces?agent=scout&limit=5", `/api/debug/traces?run_id=${RUN_ID}&limit=30`]);
    expect(shown[0]).toContain("@scout  not_woken hop_limit  #dev  hop=4 limit=4");
    expect(shown[0]).toContain("Older: pier debug trace --before 2026-12-12T14:44:03.120Z_7");
  });

  it("refuses what is not a message, options with a message, and a wrong --run or --limit", async () => {
    const { asked, context } = server({});
    await expect(debugCommand(context, ["trace", "#dev"])).rejects.toThrow(UsageError);
    await expect(debugCommand(context, ["trace", "#dev:12", "--agent", "scout"])).rejects.toThrow(/takes no options/);
    await expect(debugCommand(context, ["trace", "--run", "nope"])).rejects.toThrow(/--run takes a Run's id/);
    await expect(debugCommand(context, ["trace", "--limit", "501"])).rejects.toThrow(/from 1 to 500/);
    expect(asked).toEqual([]);
  });
});
