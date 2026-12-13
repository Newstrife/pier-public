import { expect } from "vitest";

import { appendMessage } from "../packages/server/src/messages/appendMessage.ts";
import type { MessageDto } from "../packages/shared/src/protocol/index.ts";
import { hashForTarget, withMessage } from "../packages/web/src/routeHash.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("an agent's wakes coming back again and again (T-629)", () => {
  it("fold into one row that a link to one of them unfolds, and that the reader can fold again", { timeout: 60_000 }, async ({ web }) => {
    const { api, browser, database, server, signIn, workspace } = web;
    const { agent } = workspace;
    const target = `@${agent.handle}`;
    const path = `/api/conversations/${encodeURIComponent(target)}/messages`;
    const { message } = await api<{ message: MessageDto }>("POST", path, { content: "Look for a new release each half hour." });
    await database.db.transaction(async (tx) => {
      for (const wake of [12, 13, 12]) {
        await appendMessage(tx, {
          conversationId: message.conversation_id,
          senderId: agent.id,
          kind: "event",
          content: `is back, as it comes every 1 h (wake ${wake}): look for a new release${wake === 13 ? " and compare it" : ""}`,
          metadata: { wake, self_wake: true },
          wakeDepth: 1,
          countsUnread: false,
          breaksFreshness: false,
        });
      }
    });
    await api("GET", path);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await signIn(page);
      // Messages 2 to 4 are the returns; the link names the second.
      await page.goto(`${server.url}/${withMessage(hashForTarget(target), 3)}`, { waitUntil: "networkidle" });
      const summary = page.getByRole("button", { name: /Came back 3 times · wakes 12, 13/ });
      await summary.waitFor();
      const linked = page.getByText("(wake 13): look for a new release and compare it");
      await linked.waitFor();
      expect(await summary.getAttribute("aria-expanded")).toBe("true");

      await summary.click();
      await expect.poll(async () => summary.getAttribute("aria-expanded")).toBe("false");
      expect(await linked.count()).toBe(0);
      await summary.click();
      await linked.waitFor();
    } finally {
      await context.close();
    }
  });
});
