import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import type { RuntimeAccountRequestFrame, RuntimeAccountResultFrame } from "@pier/shared/protocol";

import { LoginGate } from "./loginGate.ts";
import { accountsOf, createRuntimeAccounts, signedInAs, type Exec, type Finished } from "./runtimeAccounts.ts";

/** magpie's own words, as `magpie accounts claude --json` printed them on a Mac (0.1.6462), with neutral names. */
const LISTED = JSON.stringify([
  { agent: "claude", user: "ada@example.com · Keel", plan: "team", active: false, on: true, windows: [] },
  { agent: "claude", user: "bob@example.com", plan: "ultra", active: true, on: true, windows: [{ name: "7 days", used: 27 }] },
  { agent: "claude", user: "cy@example.com", plan: "max", active: false, lapsed: "sign in again", alias: "Spare" },
]);
const STATUS = (email: string, orgName?: string) => JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email, ...(orgName === undefined ? {} : { orgName }) });
const ok = (stdout = ""): Finished => ({ code: 0, stdout, stderr: "", timedOut: false, missing: false });

function machine(answers: { switch?: Finished; status?: Finished; list?: Finished } = {}) {
  const ran: string[] = [];
  const exec: Exec = async (file, args) => {
    ran.push([file, ...args].join(" "));
    if (args[0] === "accounts" && args[1] === "switch") return answers.switch ?? ok("✓ claude is now signed in");
    if (args[0] === "auth") return answers.status ?? ok(STATUS("ada@example.com", "Keel"));
    return answers.list ?? ok(LISTED);
  };
  const gate = new LoginGate();
  const accounts = createRuntimeAccounts({ gate, exec });
  const ask = async (switchTo?: string): Promise<RuntimeAccountResultFrame> => {
    const sent: RuntimeAccountResultFrame[] = [];
    const frame: RuntimeAccountRequestFrame = { type: "runtime:account_request", request_id: "r-1", runtime: "claude", ...(switchTo === undefined ? {} : { switch_to: switchTo }) };
    await accounts.answer(frame, (result) => sent.push(result));
    expect(sent).toHaveLength(1);
    return sent[0] as RuntimeAccountResultFrame;
  };
  return { ran, gate, ask };
}

describe("magpie's accounts (T-649)", () => {
  it("reads magpie's rows: the organization after the email, a lapsed sign-in, a name of the owner's", () => {
    expect(accountsOf(LISTED)).toEqual([
      { id: "ada@example.com · Keel", email: "ada@example.com", organization: "Keel", plan: "team", active: false },
      { id: "bob@example.com", email: "bob@example.com", plan: "ultra", active: true },
      { id: "cy@example.com", email: "cy@example.com", plan: "max", alias: "Spare", active: false, lapsed: true },
    ]);
    expect(accountsOf("not json")).toBeUndefined();
    expect(accountsOf(JSON.stringify([{ agent: "codex", user: "x@example.com" }]))).toEqual([]);
    expect(signedInAs(STATUS("ada@example.com", "Keel"))).toEqual({ email: "ada@example.com", organization: "Keel" });
    expect(signedInAs(JSON.stringify({ loggedIn: false }))).toEqual({});
    expect(signedInAs("")).toBeUndefined();
  });

  it("lists them, and says so when magpie is missing or fails", async () => {
    expect(await machine().ask()).toMatchObject({ outcome: "listed", accounts: [{ id: "ada@example.com · Keel" }, { active: true }, { lapsed: true }] });
    expect(await machine({ list: { ...ok(), code: null, missing: true } }).ask()).toMatchObject({ outcome: "unavailable", reason: expect.stringContaining("not installed") });
    expect(await machine({ list: { ...ok(), code: 1, stderr: "boom\n" } }).ask()).toMatchObject({ outcome: "unavailable", reason: expect.stringContaining("boom") });
  });

  it("switches, checks the new sign-in with a new process, and moves the generation on before it answers", async () => {
    const { ask, ran, gate } = machine();
    expect(await ask("ada@example.com · Keel")).toMatchObject({
      outcome: "switched",
      from: "bob@example.com",
      accounts: [{ id: "ada@example.com · Keel", active: true }, { id: "bob@example.com", active: false }, { active: false }],
    });
    expect(ran).toEqual(["magpie accounts claude --json", "magpie accounts switch claude ada@example.com · Keel", "claude auth status --json"]);
    expect(gate.generation()).toBe(1);
  });

  it("does nothing for the account in use, one it does not keep, or one whose sign-in lapsed", async () => {
    for (const [wanted, outcome] of [["bob@example.com", "same"], ["dee@example.com", "unknown_account"], ["cy@example.com", "lapsed"]] as const) {
      const { ask, ran, gate } = machine();
      expect((await ask(wanted)).outcome).toBe(outcome);
      expect(ran).toEqual(["magpie accounts claude --json"]);
      expect(gate.generation()).toBe(0);
    }
  });

  it("changes nothing when magpie refuses, as with a locked keychain", async () => {
    const { ask, gate } = machine({ switch: { ...ok(), code: 1, stderr: "magpie: save Claude Code credentials: macOS's keychain prompt got no answer in time (signal: killed)\n" } });
    expect(await ask("ada@example.com · Keel")).toMatchObject({ outcome: "failed", reason: expect.stringContaining("keychain prompt got no answer") });
    expect(gate.generation()).toBe(0);
  });

  it("answers unknown, and still moves the generation on, when the switch may have been made but cannot be checked", async () => {
    const slow = machine({ switch: { ...ok(), code: null, timedOut: true } });
    expect((await slow.ask("ada@example.com · Keel")).outcome).toBe("unknown");
    expect(slow.gate.generation()).toBe(1);

    const silent = machine({ status: { ...ok(), code: null, timedOut: true } });
    expect((await silent.ask("ada@example.com · Keel")).outcome).toBe("unknown");
    expect(silent.gate.generation()).toBe(1);

    // Another organization of the same email is another account.
    const elsewhere = machine({ status: ok(STATUS("ada@example.com", "Other")) });
    expect(await elsewhere.ask("ada@example.com · Keel")).toMatchObject({ outcome: "unknown", reason: expect.stringContaining("ada@example.com · Other") });
  });

  it("refuses runtimes other than Claude", async () => {
    const sent: RuntimeAccountResultFrame[] = [];
    await createRuntimeAccounts({ gate: new LoginGate(), exec: async () => ok(LISTED) }).answer(
      { type: "runtime:account_request", request_id: "r", runtime: "codex" },
      (frame) => sent.push(frame),
    );
    expect(sent).toMatchObject([{ outcome: "unsupported" }]);
  });
});

describe("the login gate", () => {
  it("lets a switch begin only once the sessions being opened have opened, and opens none until it is over", async () => {
    const gate = new LoginGate();
    let opened!: () => void;
    const opening = gate.open(() => new Promise<string>((resolve) => (opened = () => resolve("one"))));
    const order: string[] = [];
    const switching = gate.switch(async (moved) => {
      order.push("switch");
      moved();
    });
    await sleep(5);
    expect(order).toEqual([]);
    opened();
    expect(await opening).toEqual({ value: "one", generation: 0 });
    await switching;
    expect(order).toEqual(["switch"]);
    expect(await gate.open(async () => "two")).toEqual({ value: "two", generation: 1 });
  });

  it("runs switches one at a time", async () => {
    const gate = new LoginGate();
    const order: string[] = [];
    let first!: () => void;
    const one = gate.switch(() => new Promise<void>((resolve) => (first = () => (order.push("one"), resolve()))));
    const two = gate.switch(async () => {
      order.push("two");
    });
    await sleep(5);
    expect(order).toEqual([]);
    first();
    await Promise.all([one, two]);
    expect(order).toEqual(["one", "two"]);
  });
});
