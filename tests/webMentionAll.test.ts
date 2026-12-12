/**
 * `@all` (T-402) in WebKit: the composer offers it to a person in a channel and in a thread under one, without taking
 * the place `@` and Enter give a person, and a sent `@all` shows as a mention of everyone it reached.
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { Page } from "playwright";
import { expect } from "vitest";

import * as schema from "../packages/server/src/db/schema.ts";
import { createActor } from "../packages/server/src/db/testing.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

/** Screenshots for a reviewer, when `PIER_T402_SCREENSHOT_DIR` names where to put them. */
async function shoot(page: Page, name: string): Promise<void> {
  const dir = process.env.PIER_T402_SCREENSHOT_DIR;
  if (dir === undefined || dir === "") return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

describeWeb("@all in WebKit (T-402)", () => {
  let channel = "";
  let rootSeq = 0;

  it.beforeAll(async ({ web: { api, database, workspace } }) => {
    await database.db.transaction(async (tx) => {
      // In the channel, with a handle `@a` matches; and one outside it.
      const alba = await createActor(tx, "agent", { handle: "alba", runtime: "claude" });
      await tx.insert(schema.conversationMembers).values({ conversationId: workspace.channelId, actorId: alba.id });
      await createActor(tx, "agent", { handle: "alder", runtime: "claude" });
    });
    channel = `#${workspace.channelName}`;
    const root = await api<{ message: { conv_seq: number } }>("POST", `/api/conversations/${encodeURIComponent(channel)}/messages`, {
      content: "a topic",
    });
    rootSeq = root.message.conv_seq;
  }, 60_000);

  it("offers @all last for @ and @a, first for @all, and shows the sent @all as a mention", async ({ web: { browser, server, signIn } }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await signIn(page);
      await page.goto(`${server.url}/#/c/${encodeURIComponent(channel.slice(1))}`, { waitUntil: "networkidle" });
      const composer = page.locator("div[data-composer-box] textarea").first();
      const list = page.locator('ul[role="listbox"][aria-label="Mention"]:not([hidden])').first();
      const options = list.locator('li[role="option"]');
      const selected = list.locator('li[role="option"][aria-selected="true"]');
      const everyone = list.locator("li[data-mention-all]");

      await composer.click();
      await page.keyboard.type("@");
      await list.waitFor();
      // The workspace's agent and alba are in the channel: two besides the writer.
      await expect.poll(() => everyone.getAttribute("data-mention-all")).toBe("2");
      expect(await everyone.textContent()).toContain("2 members");
      expect(await options.last().getAttribute("data-mention-all")).toBe("2");
      expect(await selected.getAttribute("data-mention-all")).toBeNull();
      await shoot(page, "at");

      await page.keyboard.type("a");
      await expect.poll(() => options.count()).toBeGreaterThan(2);
      expect(await selected.getAttribute("data-mention-all")).toBeNull();
      expect(await options.last().getAttribute("data-mention-all")).toBe("2");

      await page.keyboard.type("ll");
      await expect.poll(() => selected.getAttribute("data-mention-all")).toBe("2");
      await shoot(page, "at-all");
      await page.keyboard.press("Enter");
      expect(await composer.inputValue()).toBe("@all ");

      await page.keyboard.type("deploy at ten");
      await page.keyboard.press("Enter");
      const pill = page.locator('[data-pier-mention-all="2"]').first();
      await pill.waitFor();
      expect(await pill.textContent()).toBe("@all");
      expect(await pill.getAttribute("title")).toBe("Everyone in this channel: 2 members");
      expect(await pill.evaluate((element) => element.tagName)).toBe("SPAN");
      await shoot(page, "sent");
    } finally {
      await context.close();
    }
  });

  it("offers @all in a thread, whose composer names the channel by its id", async ({ web: { browser, server, signIn } }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await signIn(page);
      await page.goto(`${server.url}/#/c/${encodeURIComponent(`${channel.slice(1)}:${rootSeq}`)}`, { waitUntil: "networkidle" });
      const composer = page.getByRole("combobox", { name: "Reply…" });
      await composer.click();
      await page.keyboard.type("@all");
      const list = page.locator('ul[role="listbox"][aria-label="Mention"]:not([hidden])').first();
      await list.waitFor();
      const selected = list.locator('li[role="option"][aria-selected="true"]');
      await expect.poll(() => selected.getAttribute("data-mention-all")).toBe("2");
      expect(await selected.textContent()).toContain(`Everyone in ${channel}`);
    } finally {
      await context.close();
    }
  });
});
