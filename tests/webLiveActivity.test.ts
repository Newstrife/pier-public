import { expect } from "vitest";

import type {
  ConversationDto, DocResponse, InboxResponse, RunDto, SendMessageResponse, TaskResponse,
} from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Live work in Activity", () => {
  it("finds read conversations and a question during a check-in beyond a full page, without changing the history", async ({ web }) => {
    const { api, browser, server, signIn, workspace } = web;
    const agent = workspace.agent.handle;
    await api("POST", "/api/agents", { handle: "scout", runtime: "claude" });
    const { task } = await api<TaskResponse>("POST", "/api/tasks", { title: "Verify the upgrade", assignee: agent });
    await api("PATCH", `/api/tasks/${task.ref}`, { status: "in_progress" });
    await api("PATCH", `/api/tasks/${task.ref}`, {
      status: "waiting", waiting_on: "answer", waiting_for: "scout", waiting_note: "Which version is running?",
    });
    const { task: later } = await api<TaskResponse>("POST", "/api/tasks", { title: "Triage later", backlog: true });
    const { doc } = await api<DocResponse>("POST", "/api/docs", { title: "Release guide", content: "Check the upgrade." });
    const channel = `#${workspace.channelName}`;
    const post = (to: string, content: string) =>
      api<SendMessageResponse>("POST", `/api/conversations/${encodeURIComponent(to)}/messages`, { content });
    const root = await post(channel, "Review the upgrade");
    const thread = `${channel}:${root.message.conv_seq}`;
    const reply = await post(thread, "Read this first.");
    const run = (agent_handle: string, conversation: ConversationDto): RunDto => ({
      agent_handle, conversation, id: crypto.randomUUID(), runner_id: workspace.runnerId, runner_name: "mini",
      runtime: "claude", for_task: false, status: "running", started_at: new Date().toISOString(), side_question: { available: true },
    });
    const runs = [
      run("scout", { id: task.workroom_conversation_id, kind: "task", name: null, target: task.ref }),
      run(agent, { id: reply.message.conversation_id, kind: "thread", name: null, target: thread }),
      run("editor", { id: doc.conversation_id, kind: "doc", name: null, target: doc.ref }),
    ];
    for (let n = 0; n < 101; n++) await api("POST", "/api/docs", { title: `Entry ${n}`, content: "Later." });
    const request = await api<TaskResponse>("POST", "/api/tasks", { title: "Choose the target", assignee: agent });
    await api("PATCH", `/api/tasks/${request.task.ref}`, { status: "in_progress" }, workspace.agent.token);
    await api("PATCH", `/api/tasks/${request.task.ref}`, {
      status: "waiting", waiting_on: "answer", waiting_for: workspace.owner.handle, waiting_note: "Where should this go?",
    }, workspace.agent.token);
    const first = await api<InboxResponse>("GET", "/api/inbox?include_read=true&limit=100");
    const old = [task.ref, thread, doc.ref];
    expect(first.entries.some((entry) => old.includes(entry.conversation.target))).toBe(false);
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: "block", isMobile: true });
    try {
      const page = await context.newPage();
      await page.route("**/api/runs", (route) => route.fulfill({ json: { runs, queued: [] } }));
      await signIn(page);
      await page.goto(`${server.url}/#/activity`);
      const row = (target: string) => page.locator(`[data-activity-target="${target}"]`);
      const live = page.getByRole("group", { name: "Filter live activity" });
      const running = live.getByRole("button", { name: /Running/ });
      const waiting = live.getByRole("button", { name: /^Waiting \(/ });
      const backlog = page.getByRole("button", { name: /Backlog 1/ });
      await expect.poll(() => running.textContent()).toContain("3");
      await row(request.task.ref).waitFor();
      const question = page.locator(`section[aria-label="Waiting"] [data-activity-target="${task.ref}"]`);
      expect(await question.textContent()).toContain("Waiting on @scout");
      expect(await question.textContent()).toContain("@scout is working");
      expect(await row(later.ref).count()).toBe(0);
      await backlog.click();
      await row(later.ref).waitFor();
      await backlog.click();
      await running.click();
      await expect.poll(() => page.locator("[data-activity-target]").count()).toBe(3);
      for (const target of old) expect(await row(target).count()).toBe(1);
      const type = page.getByRole("group", { name: "Filter activity by type" });
      await type.getByRole("button", { name: "Tasks" }).click();
      expect(await page.locator("[data-activity-target]").count()).toBe(1);
      await type.getByRole("button", { name: "All" }).click();
      expect(await running.getAttribute("aria-pressed")).toBe("true");
      expect(await page.locator("[data-activity-target]").count()).toBe(3);
      await waiting.click();
      expect(await page.locator("[data-activity-target]").count()).toBe(1);
      await question.click();
      await page.getByRole("link", { name: "Back to Activity" }).or(page.getByRole("button", { name: "Back to Activity" })).first().click();
      await question.waitFor();
      expect(await waiting.getAttribute("aria-pressed")).toBe("true");
      await waiting.click();
      const older = page.getByRole("button", { name: "Load older activity" });
      await older.click();
      await older.waitFor({ state: "hidden" });
      for (const target of old) expect(await row(target).count()).toBe(1);
      expect(await row(thread).textContent()).toContain("Review the upgrade");
      await row(doc.ref).click();
      await expect.poll(() => page.evaluate("location.hash")).toContain(doc.ref);
      await page.goBack();
      for (const target of old) await row(target).waitFor();
      expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(375);

      // The list uses the available pane width. Only a split moves the preview below the title.
      await page.setViewportSize({ width: 1600, height: 900 });
      const title = question.getByText("Verify the upgrade", { exact: true });
      const preview = question.getByText("Which version is running?", { exact: true });
      const list = page.getByRole("region", { name: "Waiting", exact: true }).getByRole("list");
      const main = page.locator("main header").first();
      const fullWidth = (await main.boundingBox())!.width;
      expect((await list.boundingBox())!.width).toBeGreaterThanOrEqual(fullWidth - 40);
      const titleBox = (await title.boundingBox())!;
      expect((await preview.boundingBox())!.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
      await row(request.task.ref).click();
      const split = page.getByRole("button", { name: "Show side by side" });
      await split.waitFor();
      expect((await title.boundingBox())!.width).toBe(titleBox.width);
      await split.click();
      const splitWidth = (await main.boundingBox())!.width;
      expect(splitWidth).toBeLessThan(fullWidth);
      expect((await list.boundingBox())!.width).toBeGreaterThanOrEqual(splitWidth - 40);
      const stacked = (await title.boundingBox())!;
      expect((await preview.boundingBox())!.y).toBeGreaterThanOrEqual(stacked.y + stacked.height);
    } finally {
      await context.close();
    }
  }, 90_000);
});
