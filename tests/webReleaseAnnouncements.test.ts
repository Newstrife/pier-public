import { expect } from "vitest";

import { insertTask } from "../packages/server/src/db/testing.ts";
import { announceRelease } from "../packages/server/src/tasks/announceRelease.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Channel release announcements", () => {
  it("keeps builds and the unread divider visible and reveals the last build’s Tasks on a phone", { timeout: 60_000 }, async ({ web }) => {
    const { api, browser, database, server, signIn, workspace } = web;
    const { channelId, ownerId, channelName } = workspace;
    const path = `/api/conversations/${encodeURIComponent(`#${channelName}`)}/messages`;
    for (let i = 0; i < 14; i++) {
      await api("POST", path, { content: `Please check the screenshots on a phone. This is revision ${i}.` });
    }

    const repo = "example/pier";
    const merge = "a".repeat(40);
    const task = await database.db.transaction((tx) => insertTask(tx, ownerId, {
      homeId: channelId,
      status: "done",
      mergedPrs: [1, 2].map((number) => ({ number, repo, merge_commit: merge, url: `https://github.com/${repo}/pull/${number}` })),
    }));
    const another = await database.db.transaction((tx) => insertTask(tx, ownerId, {
      homeId: channelId,
      status: "done",
      mergedPrs: [{ number: 4, repo, merge_commit: merge, url: `https://github.com/${repo}/pull/4` }],
    }));
    const announce = (commit: string) => announceRelease(database.db, {
      build: { commit, built_at: new Date().toISOString() },
      repo,
      previous_commit: null,
      added_pr_count: 13,
      checkpoints: {},
      pull_requests: Array.from({ length: 13 }, (_, i) => ({ number: i + 1, commit: merge, notes: [] })),
    });
    await announce("b".repeat(40));
    await announce("c".repeat(40));
    await api("GET", path);

    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    try {
      const login = await context.newPage();
      await signIn(login);
      await login.close();
      await announce("d".repeat(40));
      const page = await context.newPage();
      // Older builds show a date as well as the time.
      await page.clock.setFixedTime(new Date(Date.now() + 86_400_000));
      await page.goto(`${server.url}/#/c/${channelName}`, { waitUntil: "networkidle" });
      const releases = page.locator("ol > li[data-release]");
      await releases.last().waitFor();
      expect(await releases.count()).toBe(3);
      expect(await page.locator('ol > li:text-is("New") + li[data-release]').allInnerTexts()).toEqual([expect.stringContaining("ddddddd")]);
      for (const row of await releases.all()) {
        expect((await row.boundingBox())!.height).toBeLessThanOrEqual(28);
        expect(await row.innerText()).toContain("13 PRs");
        expect(await row.innerText()).not.toContain("PRs #1");
      }

      const latest = releases.last();
      const toggle = latest.getByRole("button", { name: /Pier server.*ddddddd/ });
      const scroller = (await page.locator("[data-message-scroller]").boundingBox())!;
      const collapsed = (await latest.boundingBox())!;
      expect(collapsed.y + collapsed.height).toBeGreaterThan(scroller.y + scroller.height - 16);
      await page.touchscreen.tap(collapsed.x + collapsed.width / 2, collapsed.y + collapsed.height / 2);
      const ref = `T-${task.number}`;
      const link = latest.getByRole("link", { name: ref });
      expect(await link.getAttribute("href")).toBe(`#/t/${ref}`);
      expect(await latest.innerText()).toContain("PRs #1, #2");
      expect(await latest.innerText()).not.toContain("#3");
      const shown = (await latest.getByRole("link", { name: `T-${another.number}` }).boundingBox())!;
      expect(shown.y + shown.height).toBeLessThanOrEqual(scroller.y + scroller.height);
      expect(await latest.getByRole("button", { name: /More actions for message/ }).isVisible()).toBe(true);
      await page.setViewportSize({ width: 320, height: 750 });
      expect((await toggle.boundingBox())!.height).toBeLessThanOrEqual(32);
      expect(await page.evaluate("document.querySelector('[data-message-scroller]').scrollWidth")).toBe(320);
      await toggle.tap();
      expect(await link.count()).toBe(0);
      expect(await toggle.getAttribute("aria-expanded")).toBe("false");
    } finally {
      await context.close();
    }
  });
});
