import { expect } from "vitest";

import type { DocResponse, TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("A Doc's progress (T-593)", () => {
  it("lists the Tasks labelled outcome=<the Doc>, what waits on the reader first, folds past eight, and counts every decision", { timeout: 90_000 }, async ({
    web: { api, browser, server, signIn, workspace },
  }) => {
    const { agent, owner } = workspace;
    const { doc } = await api<DocResponse>("POST", "/api/docs", { title: "The phone route", content: "# The phone route\n\n> Status: still to check on a phone.\n" });
    const make = async (title: string) =>
      (await api<TaskResponse>("POST", "/api/tasks", { title, assignee: agent.handle, labels: { outcome: doc.ref } })).task.ref;
    const refs: string[] = [];
    for (let each = 0; each < 8; each += 1) refs.push(await make(`Piece ${each}`));
    // Asked for an approval seven times: every decision counts, not only the newest few.
    const asked = await make("Merge the push fix");
    await api("PATCH", `/api/tasks/${asked}`, { status: "in_progress" }, agent.token);
    for (let each = 0; each < 7; each += 1) {
      await api("PATCH", `/api/tasks/${asked}`, { status: "waiting", waiting_on: "approval", waiting_for: owner.handle, waiting_note: `Merge round ${each}?` }, agent.token);
      await api("POST", `/api/tasks/${asked}/approve`, {});
    }
    await api("PATCH", `/api/tasks/${asked}`, { status: "waiting", waiting_on: "answer", waiting_for: owner.handle, waiting_note: "Deploy now?" }, agent.token);
    // Not labelled with this Doc: not counted.
    await api("POST", "/api/tasks", { title: "Only reads it", assignee: agent.handle, brief: `Background: ${doc.ref}.` });

    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.goto(`${server.url}/#/d/${doc.ref}`, { waitUntil: "networkidle" });
      const progress = page.locator(`[data-outcome-progress="${doc.ref}"]`);
      await progress.waitFor();
      expect(await progress.locator("[data-outcome-line]").innerText()).toBe("9 Tasks: 1 waiting, 8 todo · 1 waits on you");
      const rows = progress.locator("[data-outcome-task]");
      expect(await rows.count()).toBe(8);
      const first = rows.first();
      expect(await first.getAttribute("data-outcome-task")).toBe(asked);
      expect(await first.innerText()).toContain("waits on you for an answer");
      expect(await first.innerText()).toContain(`approved by ${owner.handle} (7 decisions)`);
      await progress.getByRole("button", { name: "Show all 9" }).click();
      expect(await rows.count()).toBe(9);
      // Links is another view of the same visit: it replaces the entry, as the header's Links does.
      const entries = await page.evaluate("history.length");
      await progress.getByRole("link", { name: "Links", exact: true }).click();
      await page.waitForURL(`**/#/d/${doc.ref}?v=links`);
      expect(await page.evaluate("history.length")).toBe(entries);
    } finally {
      await context.close();
    }
  });
});
