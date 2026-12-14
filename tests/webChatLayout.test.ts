import type { Locator } from "playwright";
import { expect } from "vitest";

import { legacyDirectReply } from "../packages/server/src/db/testing.ts";
import type { SendMessageResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

async function checkWideChat(pane: Locator, composer = true) {
  const stream = pane.locator("[data-message-scroller]");
  const row = stream.locator("li[data-conv-seq]").last();
  const paragraph = row.locator(".message-prose .markdown > p").first();
  await paragraph.waitFor();
  // A maximized thread can occupy a fractional number of CSS pixels.
  const { x: left, width } = (await stream.boundingBox())!;
  expect(width).toBeGreaterThan(1024);
  expect((await row.boundingBox())!.width).toBe(width);
  expect((await row.locator("[data-finger-avatar-trigger]").boundingBox())!.x).toBe(left + 16);
  if (composer) expect(await pane.locator("[data-composer-box]").boundingBox()).toMatchObject({ x: left + 16, width: width - 32 });

  const text = (await paragraph.boundingBox())!;
  expect(text.width).toBe(832);
  expect(text.x).toBe((await row.locator("[data-finger-trigger]").boundingBox())!.x);
  for (const block of [".code-block", "table"]) {
    const bounds = (await row.locator(block).boundingBox())!;
    expect(bounds.x).toBe(text.x);
    expect(bounds.x + bounds.width).toBe(left + width - 16);
  }
  return text.x;
}

describeWeb("Chat layout", () => {
  it("aligns channels, DMs and maximized threads with the pane and limits only prose", async ({ web }) => {
    const { api, browser, database, server, signIn, workspace: { channelName, agent } } = web;
    const content = [
      "这是一段需要换行的消息。".repeat(8),
      "~~~\necho hello\n~~~",
      "| A | B |\n| --- | --- |\n| 1 | 2 |",
    ].join("\n\n");
    const send = async (target: string) =>
      (await api<SendMessageResponse>("POST", `/api/conversations/${encodeURIComponent(target)}/messages`, { content })).message;
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await signIn(page);
      for (const [target, route] of [
        [`#${channelName}`, `c/${channelName}`],
        [`@${agent.handle}`, `dm/${agent.handle}`],
      ] as const) {
        const { conv_seq: seq, conversation_id: parentId } = await send(target);
        // A direct conversation has no threads now (T-669): one kept from before is laid out the same.
        if (target.startsWith("@")) await database.db.transaction((tx) => legacyDirectReply(tx, parentId, seq, { senderId: agent.id, content }));
        else await send(`${target}:${seq}`);
        await page.goto(`${server.url}/#/${route}`, { waitUntil: "networkidle" });
        const textLeft = await checkWideChat(page.locator("main"));
        const replies = page.locator(`[data-thread-trigger="${seq}"]`);
        expect((await replies.boundingBox())!.x).toBe(textLeft);
        await replies.click();
        await page.getByRole("button", { name: "Maximize thread" }).click();
        const thread = page.locator('[data-side-pane="maximized"]');
        // A thread kept under a direct message is read-only: no composer (T-669).
        const replyLeft = await checkWideChat(thread, !target.startsWith("@"));
        const root = thread.locator("[data-thread-root-card] .markdown > p").first();
        expect(await root.boundingBox()).toMatchObject({ x: replyLeft, width: 832 });
      }
    } finally {
      await context.close();
    }
  }, 45_000);
});
