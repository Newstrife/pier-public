import { expect } from "vitest";

import { insertTask } from "../packages/server/src/db/testing.ts";
import { appendMessage } from "../packages/server/src/messages/appendMessage.ts";
import type { MessageDto } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Task updates in a direct conversation", () => {
  it("shows the outcome on a phone and opens long results without losing the first line", { timeout: 60_000 }, async ({ web }) => {
    const { api, browser, database, server, signIn, workspace } = web;
    const { owner, agent } = workspace;
    const path = `/api/conversations/${encodeURIComponent(`@${agent.handle}`)}/messages`;
    const { message } = await api<{ message: MessageDto }>("POST", path, { content: "Please check the phone layout." });
    const result = "PR #297 merged (f449018). " + "The Refresh button remains enabled during a background update. ".repeat(30) + "**Verified on WebKit.**";
    const task = await database.db.transaction(async (tx) => {
      const conversationId = message.conversation_id;
      const made = await insertTask(tx, owner.id, {
        title: "修复刷新按钮闪烁",
        homeId: conversationId,
        status: "done",
        originMessageId: message.id,
        result: { summary: result },
      });
      const append = (content: string, ref?: string) => appendMessage(tx, {
        conversationId, content, senderId: agent.id,
        kind: ref === undefined ? "event" : "projection",
        metadata: ref === undefined ? {} : { task_ref: ref },
        countsUnread: true, breaksFreshness: false,
      });
      const ref = `T-${made.number}`;
      await append(`${ref} is done: 修复刷新按钮闪烁\n${result}`, ref);
      await append("Run failed (connection lost). Pier will try again in 15 s.");
      await append("Run failed 3 times in a row (connection lost). Pier has stopped retrying; a new message starts a new attempt.");
      await append(`T-21 is done: Sidebar\n${"可在手机上展开左侧栏查看所有任务".repeat(12)}`, "T-21");
      await append("T-22 was canceled: Duplicated", "T-22");
      return ref;
    });
    await api("GET", path);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.goto(`${server.url}/#/dm/${agent.handle}`, { waitUntil: "networkidle" });
      const row = page.locator('li[data-conv-seq="2"]');
      const preview = row.getByRole("button", { name: `Show details for ${task}` });
      await preview.waitFor();
      expect(await preview.innerText()).toContain("PR #297 merged (f449018).");
      expect(await preview.innerText()).not.toContain("background update");
      expect((await preview.boundingBox())!.height).toBeLessThan(32);
      expect(await page.locator(`[data-origin-task="${task}"]`).count()).toBe(0);
      expect(await row.locator("a").getAttribute("href")).toBe(`#/t/${task}`);
      await preview.tap();
      await row.getByText("Verified on WebKit.").waitFor();
      expect((await row.boundingBox())!.y).toBeGreaterThan(0);
      await row.getByRole("button", { name: `Hide details for ${task}` }).tap();
      await preview.waitFor();
      expect(await row.getByText("Verified on WebKit.").count()).toBe(0);

      expect(await page.locator('li[data-conv-seq="3"]').innerText()).toContain("try again");
      expect(await page.locator('li[data-conv-seq="4"]').innerText()).toContain("stopped retrying");
      const group = page.locator('li[data-conv-seq="5"] button[aria-expanded="false"]');
      expect(await group.innerText()).toMatch(/T-21\s*Done\s*T-22\s*Canceled/);
      await group.tap();
      await page.locator('li[data-conv-seq="6"] a[data-pier-ref="T-22"]').waitFor();
      const chinese = page.getByRole("button", { name: "Show details for T-21" });
      expect((await chinese.boundingBox())!.height).toBeLessThan(32);
      await chinese.tap();
      expect((await page.locator('li[data-conv-seq="5"]').innerText()).includes("可在手机上展开左侧栏查看所有任务".repeat(12))).toBe(true);
      expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
    } finally {
      await context.close();
    }
  });
});
