/**
 * The Task page's review of an agent's request to publish several Docs (T-735): each Doc is named at once from the
 * request's own list, its public text and warnings are read once per request, and a change to any Doc reads only that
 * list again. A Doc whose draft changed since it was asked is marked from that list and approving is withdrawn; one whose
 * text could not be read can be read again on its own.
 */

import type { Page, Request } from "playwright";
import { expect } from "vitest";

import { startRun } from "../packages/server/src/db/testing.ts";

import { describeWeb, webTest as it } from "./web/harness.ts";

interface Created {
  readonly task: { readonly ref: string; readonly id: string; readonly workroom_conversation_id: string };
}

const PUBLICATION = /\/api\/docs\/(D-\d+)\/publication$/;

/** Counts the page's reads of each Doc's publication state and of the request's list. */
function countReads(page: Page) {
  const publication = new Map<string, number>();
  let list = 0;
  page.on("request", (request: Request) => {
    if (request.method() !== "GET") return;
    const path = new URL(request.url()).pathname;
    const doc = PUBLICATION.exec(path)?.[1];
    if (doc !== undefined) publication.set(doc, (publication.get(doc) ?? 0) + 1);
    if (path.endsWith("/waiting-action")) list += 1;
  });
  return {
    publication: () => [...publication.values()].reduce((sum, each) => sum + each, 0),
    of: (doc: string) => publication.get(doc) ?? 0,
    list: () => list,
  };
}

describeWeb("reviewing a request to publish several Docs", () => {
  it("names each Doc at once, reads each once, and marks one that changed without reading them all again", { timeout: 90_000 }, async ({ web }) => {
    const { api, browser, database, server, signIn, workspace } = web;
    const agent = workspace.agent;
    const created = (await api<Created>("POST", "/api/tasks", { title: "Publish the series", home: `#${workspace.channelName}`, assignee: agent.handle })).task;
    const run = await database.db.transaction((tx) =>
      startRun(tx, workspace, { agentId: workspace.agentId, taskId: created.id, targetConversationId: created.workroom_conversation_id, status: "running" }),
    );
    const asRun = (body: unknown) =>
      fetch(`${server.url}/api/tasks/${created.ref}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${run.asRun.token}`, "x-pier-run-id": run.asRun.runId, "content-type": "application/json" },
        body: JSON.stringify(body),
      }).then((response) => expect(response.status).toBe(200));
    await asRun({ status: "in_progress" });

    const refs: string[] = [];
    for (const n of [1, 2, 3, 4]) {
      const doc = (await api<{ doc: { ref: string } }>("POST", "/api/docs", { title: `Notes ${n}`, content: "Internal notes", home: `#${workspace.channelName}` })).doc;
      await api("PUT", `/api/docs/${doc.ref}/publication/draft`, { title: `Article ${n}`, content: `The public text of article ${n}.`, expected_revision: 0 }, agent.token);
      refs.push(doc.ref);
    }
    const unrelated = (await api<{ doc: { ref: string } }>("POST", "/api/docs", { title: "Unrelated", content: "Other notes", home: `#${workspace.channelName}` })).doc.ref;
    await asRun({ status: "waiting", waiting_on: "approval", waiting_action: { kind: "publish_docs", docs: refs } });

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await signIn(page);
      const reads = countReads(page);
      // The third Doc's reads fail until it is let through; the others hold back long enough to see the titles first.
      let failing = true;
      await page.route(PUBLICATION, async (route) => {
        const doc = PUBLICATION.exec(new URL(route.request().url()).pathname)?.[1];
        if (doc === refs[2] && failing) {
          await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL", message: "Something broke." } }) });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 600));
        await route.continue();
      });
      await page.goto(`${server.url}/#/t/${created.ref}`);

      const review = page.locator(`[data-publish-review="${created.ref}"]`);
      const line = (ref: string) => review.locator(`[data-publish-doc="${ref}"]`);
      const approve = review.locator('[data-waiting-option="approved"]');
      // Titles from the request's list, before any Doc's own state is read.
      await expect.poll(() => line(refs[0]!).textContent()).toContain("Article 1");
      expect(await line(refs[3]!).textContent()).toContain("Checking");

      // The failed Doc says so and can be read again on its own; approving waits for it.
      await expect.poll(() => line(refs[2]!).textContent(), { timeout: 20_000 }).toContain("Not checked");
      await expect.poll(() => line(refs[0]!).textContent()).toContain("Ready");
      expect(await approve.isDisabled()).toBe(true);
      const failedReads = reads.of(refs[2]!);
      failing = false;
      await line(refs[2]!).getByRole("button", { name: "Try again" }).click();
      await expect.poll(() => line(refs[2]!).textContent()).toContain("Ready");
      expect(reads.of(refs[2]!)).toBe(failedReads + 1);
      await expect.poll(() => approve.isDisabled()).toBe(false);
      expect(await approve.textContent()).toContain("Publish 4 Docs");
      const settledReads = reads.publication();

      // Another Doc changes: only the request's list is read again.
      const listReads = reads.list();
      await api("PATCH", `/api/docs/${unrelated}`, { status: "settled" });
      await expect.poll(() => reads.list(), { timeout: 10_000 }).toBeGreaterThan(listReads);
      expect(reads.publication()).toBe(settledReads);
      expect(await approve.isDisabled()).toBe(false);

      // One of the Docs is saved again: its line says so, approving is withdrawn, and still no Doc is read again.
      await api("PUT", `/api/docs/${refs[1]}/publication/draft`, { title: "Article 2, revised", content: "Revised text.", expected_revision: 1 }, agent.token);
      await expect.poll(() => line(refs[1]!).textContent(), { timeout: 10_000 }).toContain("Changed since asked");
      expect(await line(refs[1]!).textContent()).toContain("Article 2, revised");
      expect(await approve.isDisabled()).toBe(true);
      // Its text as read before does not open under the new title.
      expect(await line(refs[1]!).locator("button[aria-expanded]").isDisabled()).toBe(true);
      expect(reads.publication()).toBe(settledReads);
      expect(reads.of(refs[0]!)).toBe(1);
    } finally {
      await context.close();
    }
  });
});

