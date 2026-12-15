/**
 * The timeline folds Pier server's pull request events into one row that says where each pull request stands (T-706).
 * The page reads them back from their text, so what the server says now, and what it said before, must both read.
 */
import { describe, expect, it } from "vitest";

import type { PrStatusDto } from "../packages/shared/src/protocol/index.ts";
import { resultsOf } from "../packages/server/src/tasks/prWatch.ts";
import { describePrStates, parsePrEvent, prStates } from "../packages/web/src/messages/prEvents.ts";

const HEAD = "28beb42aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const MERGE = "3dfaefbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const pr = (overrides: Partial<PrStatusDto> = {}): PrStatusDto => ({ repo: "acme/app", number: 425, url: "https://github.com/acme/app/pull/425", state: "open", head: HEAD, ...overrides });
const before = (keys: string[]) => ({ asked_at: "2026-12-14T13:00:00.000Z", marks: keys.map((key) => ({ pr: "acme/app#425", key, head: HEAD, asked_at: "2026-12-14T12:00:00.000Z" })) });
const said = (status: PrStatusDto, keys: string[] = ["watching"]) => resultsOf(status, "T-7", before(keys)).map((each) => each.content);

describe("what the server says of a pull request", () => {
  it("reads back on the page, each kind of it", () => {
    const words = [
      ...said(pr(), []),
      ...said(pr({ checks: { signature: "pass", total: 4, failed: [] } })),
      ...said(pr({ checks: { signature: "fail-1", total: 4, failed: ["check (failure)", "e2e (timed_out)"] } })),
      ...said(pr({ reviews: [{ kind: "code", status: "completed", findings: false }, { kind: "security", status: "completed", findings: null }] })),
      ...said(pr({ reviews: [{ kind: "code", status: "completed", findings: true }] })),
      ...said(pr({ state: "merged", merge_commit: MERGE })),
      ...said(pr({ state: "closed" })),
    ];
    expect(words.map((each) => parsePrEvent(each))).toEqual([
      { kind: "watch", pr: "acme/app#425" },
      { kind: "checks", pr: "acme/app#425", head: "28beb42", pass: true, count: 4 },
      { kind: "checks", pr: "acme/app#425", head: "28beb42", pass: false, failed: "check, e2e (timed out)" },
      { kind: "review", pr: "acme/app#425", head: "28beb42", review: "code", outcome: "found nothing", found: false },
      { kind: "review", pr: "acme/app#425", head: "28beb42", review: "security", outcome: "done", found: false },
      { kind: "review", pr: "acme/app#425", head: "28beb42", review: "code", outcome: "found something", found: true },
      { kind: "merged", pr: "acme/app#425", commit: "3dfaefb" },
      { kind: "closed", pr: "acme/app#425", head: "28beb42" },
    ]);
  });

  it("reads back as it was said before, too", () => {
    expect([
      "watches acme/app#425 (https://github.com/acme/app/pull/425) for T-7: when its checks finish, Codex reviews it, or it is merged or closed, it is said here and whoever has the Task is woken. No pier wake is needed for these.",
      "sees the checks on acme/app#425 pass at 269f8cc: all 4 checks GitHub listed at the time. Checks not created by then are not counted: before merging, make sure the required ones are among them.",
      "sees the checks on acme/app#425 pass again at 269f8cc, after failing: the 1 check GitHub listed at the time. Checks not created by then are not counted.",
      "sees the checks on acme/app#425 fail at 5d7c009: check (failure).",
      "sees Codex's security review of acme/app#425 at 5d7c009: it is done.",
      "sees acme/app#425 merged as 3dfaefb. If that was all of T-7's work, close it: pier task done T-7 \"…\"",
      "sees acme/app#425 closed without being merged, at 5d7c009.",
      "is live at 45ba7a1, with 4 new pull requests.",
    ].map((each) => parsePrEvent(each)?.kind)).toEqual(["watch", "checks", "checks", "checks", "review", "merged", "closed", undefined]);
  });
});

const states = (contents: string[]) => describePrStates(prStates(contents.map((each) => parsePrEvent(each)!)));

describe("a run of pull request events in the timeline", () => {
  it("says the checks of an older head with it, Codex finding something, and the end", () => {
    const pass = "acme/app#425: checks pass at 269f8cc (4/4).";
    expect(states([pass, "acme/app#425: Codex code review at 28beb42 found something, read it with gh pr view 425 --comments."])).toBe(
      "PR #425 @28beb42 · checks 4/4 pass @269f8cc · Codex: code found something",
    );
    expect(prStates([parsePrEvent("acme/app#425: Codex code review at 28beb42 found something, read it.")!])[0]?.parts[0]?.tone).toBe("bad");
    expect(states([pass, "acme/app#425 merged as 3dfaefb. If that was all of T-7's work: pier task done T-7 \"…\""])).toBe("PR #425 · merged as 3dfaefb");
    expect(states([pass, "acme/app#425 closed without merging, at 269f8cc.", "watches acme/app#425 for T-7 (https://example.com): …"])).toBe("PR #425 @269f8cc · checks 4/4 pass");
    expect(states([pass, "acme/lib#9: checks pass at 1234567 (2/2)."])).toBe("acme/app#425 @269f8cc · checks 4/4 pass; acme/lib#9 @1234567 · checks 2/2 pass");
  });
});
