import type { AgentReview, ReviewExample, UsageSummaryDto } from "@pier/shared/protocol";

import { formatUsd } from "../agents/agentUsage.ts";
import { hashForDoc, hashForTarget, withMessage } from "../routeHash.ts";
import { formatCompactTokens, metricValue } from "../usage/workspaceUsage.ts";

type Kind = ReviewExample["kind"];

export const exampleLabel: Record<Kind, string> = {
  merge: "Merged PR", approval: "Your approval", answer: "Answer", done: "Task result", doc: "New Doc",
  attachment: "Attachment link", chat: "Message", ongoing: "In progress or waiting", mention: "Mention before ask",
  rounds: "Repeat requests", reopen: "Reopened", closed: "Closed PR", handoff: "Reassigned", peers: "Several agents", ask: "Asked you",
};

export const workKinds: readonly Kind[] = ["merge", "approval", "answer", "doc", "attachment", "done", "ongoing", "chat"];
export const contactKinds: readonly Kind[] = ["mention", "rounds", "closed", "reopen", "peers", "handoff", "ask"];

export function examplesFor(row: AgentReview, kinds: readonly Kind[]): ReviewExample[] {
  return kinds.flatMap((kind) => row.examples.filter((item) => item.kind === kind));
}

export function evidenceHash(item: ReviewExample): string {
  return item.kind === "doc" ? hashForDoc(item.target) : withMessage(hashForTarget(item.target), item.seq ?? undefined);
}

export function usageText(usage: UsageSummaryDto): { tokens: string; cost: string } {
  if (usage.runs === 0) return { tokens: "No Runs", cost: "—" };
  const total = metricValue(usage.tokens, "all");
  const { usd, status } = usage.cost;
  return {
    tokens: total.value === null ? "Unknown" : `${formatCompactTokens(total.value)}${total.status === "partial" ? "+" : ""} tokens`,
    cost: usd === null || status === "unknown" ? "Unpriced"
      : status === "partial" ? `${formatUsd(usd)} partial` : formatUsd(usd),
  };
}

export function reviewSummary(row: AgentReview): string {
  const facts = [row.merged ? `${row.merged} merged` : "No merge recorded"];
  if (row.tracked) facts.push(`${row.deployed} in build${row.tracked < row.merged ? ` (${row.tracked} checked)` : ""}`);
  if (row.approved) facts.push(`${row.approved} approved`);
  if (row.answered_tasks) facts.push(`Answered ${row.answered_tasks} Task${row.answered_tasks === 1 ? "" : "s"}`);
  return facts.join(" · ");
}

/** Each cue is a link to something the reader can check, never a verdict on its value. */
export function reviewCue(row: AgentReview): { text: string; item?: ReviewExample } {
  const item = examplesFor(row, contactKinds)[0];
  if (item) {
    switch (item.kind) {
      case "mention":
        return { item, text: `${row.paired_mentions} mention${row.paired_mentions === 1 ? "" : "s"} just before asking.` };
      case "rounds":
      case "peers":
      case "ask":
        return { item, text: item.kind === "ask" ? "See the latest request to you." : item.text };
      case "closed":
        return { item, text: "Check why the PR closed." };
      case "reopen":
        return { item, text: "Check what reopened the Task." };
      case "handoff":
        return { item, text: `Handed off to @${item.peer}.` };
    }
  }
  const answer = row.examples.find((each) => each.kind === "answer");
  if (answer) return { item: answer, text: "See what followed the answer." };
  const ongoing = row.examples.find((each) => each.kind === "ongoing");
  if (ongoing) return { item: ongoing, text: "Check the open Task." };
  if (row.hidden_runs) return { text: "Some work is private." };
  if (!row.usage.runs) return { text: "No Runs started in this period." };
  return { text: "No repeat requests recorded." };
}
