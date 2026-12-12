import type { UsageSummaryDto } from "./usage.ts";

/** The owner's review uses the same rolling windows as the collaboration map. */
export type ReviewPeriod = "7d" | "30d";

/** An example links back to the evidence. The text is an excerpt, never a judgement about the work. */
export interface ReviewExample {
  readonly kind: "merge" | "approval" | "answer" | "done" | "doc" | "attachment" | "chat" | "ongoing"
    | "mention" | "rounds" | "reopen" | "closed" | "handoff" | "peers" | "ask";
  readonly target: string;
  readonly seq: number | null;
  readonly text: string;
  readonly at: string;
  readonly peer?: string;
  readonly count?: number;
  readonly tokens?: number;
  readonly deployed?: boolean;
}

export interface AgentReview {
  readonly handle: string;
  readonly avatar_seed: string | null;
  readonly runtime: string | null;
  readonly usage: UsageSummaryDto;
  readonly hidden_runs: number;
  readonly failed_runs: number;
  readonly last_run: string | null;
  readonly elapsed_ms: number;
  readonly merged: number;
  /** Only PRs for which the current release can give an answer enter the denominator. */
  readonly tracked: number;
  readonly deployed: number;
  readonly completed: number;
  readonly approved: number;
  readonly answered_tasks: number;
  readonly reopened: number;
  readonly closed_prs: number;
  readonly asks: number;
  readonly wait_ms: number;
  readonly chats: number;
  readonly paired_mentions: number;
  readonly repeated_pairs: number;
  readonly examples: readonly ReviewExample[];
}

export interface AgentReviewResponse {
  readonly period: ReviewPeriod;
  readonly since: string;
  readonly until: string;
  readonly agents: readonly AgentReview[];
}
