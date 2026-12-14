import { describe, expect, it } from "vitest";

import type { RuntimeAccountDto, RuntimeAccountsResponse } from "@pier/shared/protocol";

import { accountLabel, accountsSay } from "./runtimeAccounts.ts";

const account = (over: Partial<RuntimeAccountDto> = {}): RuntimeAccountDto => ({ id: "ada@example.com", email: "ada@example.com", active: false, ...over });
const answer = (over: Partial<RuntimeAccountsResponse>): RuntimeAccountsResponse => ({ runner_id: "r", runtime: "claude", outcome: "listed", accounts: [], ...over });

describe("accountLabel", () => {
  it("names the organization after the email, and a name of the owner's first", () => {
    expect(accountLabel(account())).toBe("ada@example.com");
    expect(accountLabel(account({ organization: "Keel" }))).toBe("ada@example.com · Keel");
    expect(accountLabel(account({ organization: "Keel", alias: "Work" }))).toBe("Work (ada@example.com · Keel)");
  });
});

describe("accountsSay", () => {
  it("says nothing of a list with an account to switch to", () => {
    expect(accountsSay(answer({ accounts: [account({ active: true }), account({ id: "bob@example.com", email: "bob@example.com" })] }))).toBeUndefined();
  });

  it("says when there is nothing to switch to", () => {
    expect(accountsSay(answer({}))?.tone).toBe("warn");
    expect(accountsSay(answer({ accounts: [account({ active: true }), account({ id: "b", lapsed: true })] }))).toEqual({
      text: "There is no other account to switch to.",
      tone: "fine",
    });
  });

  it("tells a switch that went through as fine, and any other outcome as a warning", () => {
    expect(accountsSay(answer({ outcome: "switched", message: "Done." }))).toEqual({ text: "Done.", tone: "fine" });
    expect(accountsSay(answer({ outcome: "failed", message: "magpie did not switch: locked." }))).toEqual({ text: "magpie did not switch: locked.", tone: "warn" });
    expect(accountsSay(answer({ outcome: "unknown" }))?.text).toMatch(/not known whether the switch was made/);
    expect(accountsSay(answer({ outcome: "lapsed" }))).toEqual({ text: "Nothing changed.", tone: "warn" });
  });
});
