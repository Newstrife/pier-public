import { describe, expect, it } from "vitest";

import type { AgentReview, ReviewExample } from "@pier/shared/protocol";

import { hashForAgentReview, placeFromHash } from "../routes.ts";
import { EMPTY_SUMMARY } from "../usage/workspaceUsage.ts";
import { evidenceHash, examplesFor, reviewCue, reviewSummary, usageText, workKinds } from "./review.ts";

const row: AgentReview = {
  handle: "river", avatar_seed: null, runtime: null, usage: EMPTY_SUMMARY, hidden_runs: 0, failed_runs: 0,
  last_run: null, elapsed_ms: 0, merged: 0, tracked: 0, deployed: 0, completed: 0, approved: 0,
  answered_tasks: 0, reopened: 0, closed_prs: 0, asks: 0, wait_ms: 0, chats: 0, paired_mentions: 0,
  repeated_pairs: 0, examples: [],
};
const answer: ReviewExample = { kind: "answer", target: "T-12", seq: 5, text: "Keep the draft.", at: "2026-12-12T12:00:00Z" };

describe("Reviewing evidence", () => {
  it("round-trips both periods and falls back to the shorter one", () => {
    expect(hashForAgentReview("7d")).toBe("#/manage/review");
    expect(placeFromHash(hashForAgentReview("30d"))).toEqual({ kind: "agent_review", period: "30d" });
    expect(placeFromHash("#/manage/review?period=all")).toEqual({ kind: "agent_review", period: "7d" });
  });

  it("separates self-closure, review answers, approvals and partial release coverage", () => {
    expect(reviewSummary({ ...row, completed: 3, answered_tasks: 2 })).toBe("No merge recorded · Answered 2 Tasks");
    expect(reviewSummary({ ...row, merged: 4, tracked: 2, deployed: 1, approved: 2 }))
      .toBe("4 merged · 1 in build (2 checked) · 2 approved");
    expect(reviewSummary({ ...row, merged: 1 })).toBe("1 merged");
  });

  it("shows a link to the relevant evidence even when no PR was recorded", () => {
    const direct = { ...answer, kind: "attachment" as const, target: "#design:7" };
    const mention = { ...answer, kind: "mention" as const, seq: 2 };
    const sample = { ...row, examples: [direct, answer, mention], paired_mentions: 1 };
    expect(examplesFor(sample, workKinds)).toEqual([answer, direct]);
    expect(reviewCue(sample).item).toBe(mention);
    expect(evidenceHash(answer)).toBe("#/t/T-12?m=5");
    expect(evidenceHash(direct)).toBe("#/c/design%3A7?m=5");
    expect(evidenceHash({ ...answer, kind: "doc", target: "D-9", seq: null })).toBe("#/d/D-9");
    expect(reviewCue({ ...row, hidden_runs: 1 }).text).toContain("private");
  });

  it("distinguishes inactivity from missing or partial pricing", () => {
    expect(usageText(row.usage).tokens).toBe("No Runs");
    expect(usageText({ ...row.usage, runs: 1, cost: { usd: null, status: "unknown" } }).cost).toBe("Unpriced");
    expect(usageText({ ...row.usage, runs: 2, cost: { usd: 3, status: "partial" } }).cost).toBe("$3.00 partial");
  });
});
