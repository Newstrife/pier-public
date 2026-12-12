import { expect } from "vitest";

import type { AgentReview, AgentReviewResponse, ReviewExample, TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

const at = "2026-12-12T15:00:00.000Z";
const value = (n: number) => ({ value: n, status: "complete" as const });
const base: AgentReview = {
  handle: "ada", avatar_seed: null, runtime: "codex", hidden_runs: 0, failed_runs: 0, last_run: at,
  elapsed_ms: 8_400_000, merged: 3, tracked: 3, deployed: 2, completed: 5, approved: 1, answered_tasks: 0,
  reopened: 0, closed_prs: 0, asks: 2, wait_ms: 960_000, chats: 3, paired_mentions: 1, repeated_pairs: 0,
  usage: {
    runs: 14, cost: { usd: 23.18, status: "partial" },
    tokens: { input: value(12_500_000), input_new: value(2_500_000), cache_read: value(10_000_000), cache_write: value(0), output: value(300_000) },
  },
  examples: [],
};

describeWeb("Agent review", () => {
  it("opens the owner's live review from Manage, switches periods and follows a Task result", async ({ web }) => {
    const context = await web.browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    try {
      const { task } = await web.api<TaskResponse>("POST", "/api/tasks", {
        title: "Restore a saved draft", assignee: web.workspace.agent.handle, home: null,
      });
      const path = `/api/tasks/${task.ref}`;
      await web.api("PATCH", path, { status: "in_progress" }, web.workspace.agent.token);
      await web.api("PATCH", path, { status: "done", result: "The draft survives a reload." }, web.workspace.agent.token);
      await web.signIn(page);
      await page.goto(`${web.server.url}/#/manage`);
      await page.getByRole("link", { name: /Agent review/ }).click();
      await page.getByRole("heading", { name: "Agent review" }).waitFor();
      expect(await page.getByRole("button", { name: "7 days" }).getAttribute("aria-pressed")).toBe("true");
      await page.getByText("No merge recorded", { exact: true }).first().waitFor();
      await page.getByRole("button", { name: "30 days" }).click();
      await page.getByRole("button", { name: `Review @${web.workspace.agent.handle}` }).click();
      expect(page.url()).toContain("#/manage/review?period=30d");
      expect(await page.getByRole("link", { name: "Collab", exact: true }).last().getAttribute("href")).toBe("#/collab?period=30d");
      const item = page.getByRole("link", { name: new RegExp(`^${task.ref}:`) }).first();
      await item.click();
      await expect.poll(() => page.url()).toContain(`#/t/${task.ref}?m=`);
      await page.getByText(/The draft survives a reload/).first().waitFor();
    } finally {
      await context.close();
    }
  }, 60_000);

  it("keeps long names and linked evidence usable on a phone and recovers from a failed read", async ({ web }) => {
    const context = await web.browser.newContext({
      viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, colorScheme: "dark", serviceWorkers: "block",
    });
    const page = await context.newPage();
    const sample: ReviewExample = { kind: "merge", target: "T-42", seq: 9, text: "tools/site#37 · Restore a saved draft", at, deployed: true };
    const data: AgentReviewResponse = {
      period: "7d", since: "2026-12-05T15:00:00.000Z", until: at,
      agents: [
        { ...base, examples: [
          sample,
          { kind: "approval", target: "T-42", seq: 7, at, text: "You can publish the fix after the tests pass." },
          { kind: "mention", target: "T-42", seq: 5, at, text: "Mentioned @river just before asking them.", tokens: 1_230_000 },
        ] },
        { ...base, handle: "release-coordinator-with-a-long-name", merged: 0, tracked: 0, deployed: 0, approved: 0,
          answered_tasks: 8, paired_mentions: 0, repeated_pairs: 1, asks: 0,
          examples: [
            { kind: "answer", target: "T-29", seq: 12, at, text: "A second tab can still overwrite the draft." },
            { kind: "rounds", target: "T-29", seq: 4, at, text: "@ada asked @river 4 times.", count: 4 },
          ] },
      ],
    };
    let fail = true;
    try {
      await web.signIn(page);
      await page.route("**/api/agent-review?**", (route) => fail
        ? route.fulfill({ status: 503, json: { error: { code: "UNAVAILABLE", message: "Please try again." } } })
        : route.fulfill({ json: data }));
      await page.goto(`${web.server.url}/#/manage/review`);
      await page.getByRole("alert").filter({ hasText: "Could not load" }).waitFor();
      fail = false;
      await page.getByRole("button", { name: "Try again" }).click();
      const toggle = page.getByRole("button", { name: "Review @ada" });
      await toggle.waitFor();
      await toggle.click();
      await page.getByText("You can publish the fix after the tests pass.").waitFor();
      expect(await toggle.getAttribute("aria-expanded")).toBe("true");
      expect(await page.getByRole("link", { name: /mention just before asking/ }).getAttribute("href")).toBe("#/t/T-42?m=5");
      expect(await page.locator("article").evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.clientWidth))).toBe(true);
      await toggle.click();
      expect(await toggle.getAttribute("aria-expanded")).toBe("false");
    } finally {
      await context.close();
    }
  }, 60_000);
});
