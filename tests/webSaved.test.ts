/**
 * End-to-end WebKit check of saving messages (T-410): a message's "⋯" menu saves it and then offers Unsave, a
 * thread's first message saves the thread, `#/saved` lists the saves the newest first and leads back to each, a
 * row's button removes it, and a phone reaches Saved from the bottom bar's More menu.
 */

import { expect } from "vitest";

import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Saved in WebKit", () => {
  it("saves a message and a thread from their menus, lists them, opens each, and removes them", async ({ web }) => {
    const { api, browser, server, signIn, workspace } = web;
    const channel = `#${workspace.channelName}`;
    const post = (target: string, content: string) =>
      api<{ message: { conv_seq: number } }>("POST", `/api/conversations/${encodeURIComponent(target)}/messages`, { content });
    const { message: plain } = await post(channel, "Keep this decision about the harbour.");
    const { message: root } = await post(channel, "A thread worth coming back to");
    await post(`${channel}:${root.conv_seq}`, "first reply");

    const wide = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const page = await wide.newPage();
    const mobile = await phone.newPage();
    try {
      await signIn(page);
      await page.goto(`${server.url}/#/c/${workspace.channelName}`, { waitUntil: "networkidle" });

      // Save from the "⋯" menu; it then offers Unsave.
      const openMenu = async (seq: number) => {
        await page.locator(`li[data-conv-seq="${seq}"]`).hover();
        await page.getByRole("button", { name: `More actions for message ${seq}` }).click();
      };
      await openMenu(plain.conv_seq);
      await page.getByRole("menuitem", { name: "Save", exact: true }).click();
      await page.getByText("Find it under Saved.").waitFor();
      await openMenu(plain.conv_seq);
      await page.getByRole("menuitem", { name: "Unsave", exact: true }).waitFor();
      await page.keyboard.press("Escape");

      // A thread's first message saves the thread.
      await openMenu(root.conv_seq);
      await page.getByRole("menuitem", { name: "Save thread" }).click();

      // Saved, from the sidebar: the newest first, the thread with its replies.
      await page.locator('nav[aria-label="Conversations"] a[href="#/saved"]').click();
      await expect.poll(() => page.evaluate("location.hash")).toBe("#/saved");
      const rows = page.locator("[data-saved-item]");
      await expect.poll(() => rows.count()).toBe(2);
      expect(await rows.nth(0).innerText()).toContain("A thread worth coming back to");
      expect(await rows.nth(0).innerText()).toContain("Thread · 1 reply");
      expect(await rows.nth(1).innerText()).toContain("Keep this decision about the harbour.");

      // A saved thread opens the thread; a message opens where it was said.
      await rows.nth(0).getByRole("link").click();
      await page.locator(`[data-thread-root-card="${root.conv_seq}"]`).waitFor();
      await page.goBack();
      await rows.nth(1).getByRole("link").click();
      await expect.poll(() => page.evaluate("location.hash")).toMatch(new RegExp(`\\?m=${plain.conv_seq}$`));
      await page.goBack();

      // Removing a row unsaves the message, in the menu as well.
      await rows.nth(1).getByRole("button", { name: "Remove from Saved" }).click();
      await expect.poll(() => rows.count()).toBe(1);
      await page.goto(`${server.url}/#/c/${workspace.channelName}`, { waitUntil: "networkidle" });
      await openMenu(plain.conv_seq);
      await page.getByRole("menuitem", { name: "Save", exact: true }).waitFor();
      await page.keyboard.press("Escape");

      // A phone reaches Saved from More.
      await signIn(mobile);
      await mobile.goto(`${server.url}/#/`, { waitUntil: "networkidle" });
      await mobile.locator('[data-mobile-nav="more"]').click();
      await mobile.getByRole("menuitem", { name: "Saved" }).click();
      await expect.poll(() => mobile.evaluate("location.hash")).toBe("#/saved");
      await expect.poll(() => mobile.locator("[data-saved-item]").count()).toBe(1);
    } finally {
      await wide.close();
      await phone.close();
    }
  }, 90_000);
});
