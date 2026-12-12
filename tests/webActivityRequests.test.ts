import { expect } from "vitest";

import type { DocResponse, TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Responding from Activity", () => {
  it("distinguishes an incomplete waiting list from an empty one", async ({ web }) => {
    const { browser, server, signIn } = web;
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      const route = "**/api/tasks?waiting_for=me*";
      await page.route(route, (request) => request.fulfill({ json: { tasks: [], truncated: true } }));
      await signIn(page);
      await page.goto(`${server.url}/#/activity`);
      await page.getByText("Some live information is unavailable.").waitFor();
      const waiting = page.getByRole("region", { name: "Waiting on you" });
      const heading = waiting.getByRole("heading");
      expect(await heading.textContent()).toContain("…");
      await page.unroute(route);
      await page.reload();
      await expect.poll(() => heading.textContent()).toContain("0");
      expect(await waiting.locator("[data-request-target]").count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 30_000);

  it("fits thirteen requests above the phone navigation and answers a short question in place", async ({ web }) => {
    const { api, browser, server, signIn, workspace: { agent, owner } } = web;
    const pr = "https://github.com/example/pier/pull/42";
    const ask = async (title: string, note: string, approval = false) => {
      const { task } = await api<TaskResponse>("POST", "/api/tasks", { title, assignee: agent.handle });
      const path = `/api/tasks/${task.ref}`;
      await api("PATCH", path, { status: "in_progress" }, agent.token);
      const waiting = await api<TaskResponse>("PATCH", path, {
        status: "waiting", waiting_for: owner.handle, waiting_note: note, waiting_on: approval ? "approval" : "answer",
        waiting_options: approval
          ? [{ text: "Ship", decision: "approved" }, { text: "Hold", decision: "declined" }]
          : [{ text: "List" }, { text: "Grid" }],
      }, agent.token);
      return waiting.task;
    };
    const first = await ask("Pick a layout", "Which layout?");
    const second = await ask("Ship", `May I release this? (${pr}1)`, true);
    const third = await ask("Merge", `Please merge PR #42 (${pr}).`);
    const more = [];
    for (let i = 0; i < 10; i++) {
      more.push(await ask(`Task ${i} with a long title. ${"More details. ".repeat(6)}`, "请确认要使用哪个版本？".repeat(12)));
    }
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.goto(`${server.url}/#/inbox`);
      const section = page.getByRole("region", { name: "Waiting on you" });
      const targets = section.locator("[data-activity-target]");
      const only = section.getByRole("button", { name: "Waiting on you (13)" });
      await only.waitFor();
      expect(await targets.count()).toBe(13);
      expect(await targets.first().getAttribute("data-activity-target")).toBe(first.ref);
      expect(await section.locator("[data-waiting-option]").count()).toBe(0);
      expect(await section.getByRole("link", { name: `Open PR #42 on GitHub for ${third.ref}` }).getAttribute("href")).toBe(pr);
      await page.evaluate("document.fonts.ready");
      const bottom = await targets.last().boundingBox();
      expect(bottom!.y + bottom!.height).toBeLessThanOrEqual((await page.locator("[data-mobile-bottom-nav]").boundingBox())!.y);
      expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(375);
      await only.tap();
      expect(await page.getByRole("heading", { name: "Other activity" }).count()).toBe(0);
      await page.keyboard.press("j");
      expect(await page.evaluate("document.activeElement?.dataset.activityTarget")).toBe(first.ref);

      for (const task of more) await api("PATCH", `/api/tasks/${task.ref}`, { status: "in_progress" }, agent.token);
      const choose = section.getByRole("button", { name: "Answer: Grid" });
      await choose.waitFor();
      // The PR needs context. Approval buttons belong only in the full request.
      expect(await section.locator("[data-waiting-option]").count()).toBe(2);
      await section.getByRole("button", { name: "Other…" }).tap();
      await page.locator(`[data-task-waiting="${first.ref}"]`).getByRole("textbox", { name: "Answer" }).waitFor();
      await page.goBack();
      await choose.waitFor();
      const reply = page.waitForRequest(`**/api/tasks/${first.ref}/answer`);
      await choose.tap();
      expect((await reply).postDataJSON()).toEqual({ answer: "Grid", waiting_event_id: first.waiting_event_id });
      await expect.poll(() => targets.count()).toBe(2);
      expect(page.url()).toBe(`${server.url}/#/inbox`);
      expect((await api<TaskResponse>("GET", `/api/tasks/${first.ref}`)).task.status).toBe("in_progress");
      const review = section.locator(`[data-activity-target="${second.ref}"]`);
      expect(await review.textContent()).toContain("Review");
      await review.tap();
      await page.locator(`[data-task-waiting="${second.ref}"]`).getByRole("button", { name: "Approve: Ship" }).waitFor();
      expect((await api<TaskResponse>("GET", `/api/tasks/${second.ref}`)).task.status).toBe("waiting");
    } finally {
      await context.close();
    }
  }, 90_000);

  it("opens direct reviews in Comments without changing the saved pane preference", async ({ web }) => {
    const { api, browser, server, signIn, workspace: { agent, owner } } = web;
    const { doc } = await api<DocResponse>("POST", "/api/docs", { title: "Guide", content: "Read these steps.\n\n".repeat(60) });
    const context = await browser.newContext({ viewport: { width: 1366, height: 830 } });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.evaluate('localStorage.setItem("pier.docCommentsCollapsed", "1")');
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: 830 });
        await api("POST", `/api/docs/${doc.ref}/comments`, { body: `@${owner.handle} please review at ${width}.` }, agent.token);
        await page.goto(`${server.url}/#/activity`);
        await page.locator(`[data-request-target="${doc.ref}"] a`).click();
        const comments = page.getByRole("complementary", { name: "Comments" });
        await comments.getByText(new RegExp(`review at ${width}`)).waitFor();
        await expect.poll(async () => (await comments.boundingBox())?.y).toBeLessThan(760);
        expect(await page.evaluate('localStorage.getItem("pier.docCommentsCollapsed")')).toBe("1");
        await page.getByRole("link", { name: "Back to Activity" }).click();
        await page.waitForURL("**/#/activity");
      }
    } finally {
      await context.close();
    }
  }, 60_000);
});
