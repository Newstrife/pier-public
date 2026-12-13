/**
 * Going back on a phone (T-579): the back control of a page opened from Activity or the conversation list
 * returns to that list with `history.back()`, and a list hidden behind a side pane keeps its scroll position.
 */

import { expect } from "vitest";

import type { Locator, Page } from "playwright";

import { describeWeb, webTest as it } from "./web/harness.ts";
import { seedSnapWorld } from "./web/snapSeed.ts";

const ACTIVITY_LIST = "main .scroll-pt-20";

// Run in the page as strings: the repository's TypeScript has no DOM types outside packages/web.
const HISTORY_LENGTH = "history.length";
const LIST_TOP = `Math.round(document.querySelector(${JSON.stringify(ACTIVITY_LIST)}).scrollTop)`;
/** Notes the list's scroll position at the moment of the next click, after anything the click itself scrolled. */
const NOTE_TOP_AT_CLICK = `document.addEventListener("click", () => { window.pierTopAtClick = ${LIST_TOP}; }, { capture: true, once: true })`;

/** The matching element nearest the middle of the screen, so clicking it does not need to scroll the list. */
async function middleOf(page: Page, selector: string): Promise<Locator> {
  const all = page.locator(selector).locator("visible=true");
  const tops = await all.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top));
  const middle = (page.viewportSize()?.height ?? 0) / 2;
  const index = tops.reduce((best, top, at) => (Math.abs(top - middle) < Math.abs(tops[best]! - middle) ? at : best), 0);
  return all.nth(index);
}

async function clickNotingTop(page: Page, link: Locator): Promise<number> {
  await page.evaluate(NOTE_TOP_AT_CLICK);
  await link.click();
  return page.evaluate("window.pierTopAtClick") as Promise<number>;
}

describeWeb("going back on a phone (T-579)", () => {
  it.beforeAll(async ({ web }) => {
    await seedSnapWorld(web);
    const { api, workspace } = web;
    // Enough Activity rows to scroll on a short phone screen.
    for (let i = 0; i < 12; i++) {
      const channel = `back-${String(i).padStart(2, "0")}`;
      await api("POST", "/api/channels", { name: channel, private: false, members: [workspace.agent.handle] });
      await api("POST", `/api/conversations/${encodeURIComponent(`#${channel}`)}/messages`, { content: `@${workspace.owner.handle} ping ${i}` }, workspace.agent.token);
    }
  }, 120_000);

  it("returns to Activity and the conversation list where they stood", async ({ web: { browser, server, signIn } }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 560 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await signIn(page);

      // Activity → a Task beside it → back: the list keeps its scroll although the pane hid it.
      await page.goto(`${server.url}/#/activity`);
      await expect.poll(() => page.locator(`${ACTIVITY_LIST} a[data-activity-target]`).count(), { timeout: 10_000 }).toBeGreaterThan(4);
      await page.waitForTimeout(500);
      await page.evaluate(`document.querySelector(${JSON.stringify(ACTIVITY_LIST)}).scrollTop = 40`);
      await page.waitForTimeout(200);
      const taskTop = await clickNotingTop(page, await middleOf(page, `${ACTIVITY_LIST} a[data-activity-kind="task"]`));
      expect(taskTop).toBeGreaterThan(0);
      await page.waitForURL(/#\/activity\?task=T-/);
      await page.locator('[aria-label="Back to Activity"]').locator("visible=true").first().click();
      await page.waitForURL(/#\/activity$/);
      await expect.poll(() => page.evaluate(LIST_TOP)).toBe(taskTop);

      // Activity → a Doc on its own page → its back control returns to Activity, without a new history entry.
      const docRow = await middleOf(page, `${ACTIVITY_LIST} a[href^="#/d/"]`);
      const docHref = await docRow.getAttribute("href");
      const docTop = await clickNotingTop(page, docRow);
      await page.waitForURL(/#\/d\/D-\d+/);
      const withDoc = await page.evaluate(HISTORY_LENGTH);
      await page.getByRole("link", { name: "Back to Activity" }).click();
      await page.waitForURL(/#\/activity$/);
      await expect.poll(() => page.evaluate(LIST_TOP)).toBe(docTop);
      expect(await page.evaluate(HISTORY_LENGTH)).toBe(withDoc);
      await page.evaluate("history.forward()");
      await page.waitForURL(`**/${docHref}`);
      await page.evaluate("history.back()");
      await page.waitForURL(/#\/activity$/);

      // The conversation list → a channel → its back control: back, not a new entry, so forward reopens the channel.
      await page.goto(`${server.url}/#/`);
      const row = page.locator('a[data-mobile-row="channel"][href="#/c/back-11"]');
      await row.waitFor();
      await row.click();
      await page.waitForURL(/#\/c\/back-11$/);
      const withChannel = await page.evaluate(HISTORY_LENGTH);
      await page.getByRole("link", { name: "Back to all conversations" }).locator("visible=true").first().click();
      await page.waitForURL(/#\/$/);
      expect(await page.evaluate(HISTORY_LENGTH)).toBe(withChannel);
      await page.evaluate("history.forward()");
      await page.waitForURL(/#\/c\/back-11$/);
    } finally {
      await context.close();
    }
  }, 60_000);
});
