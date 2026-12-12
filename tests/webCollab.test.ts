import { expect } from "vitest";

import type { CollabEdgeDto, CollabResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

const edge = (from: string, to: string, mention: number): CollabEdgeDto =>
  ({ from, to, mention, dm: 0, task: 0, ask: 0, ask_open: 0, ask_waited_ms: 0 });

describeWeb("Collaboration map", () => {
  it("finds a participant on a phone and follows both directions over the same period", async ({ web }) => {
    const context = await web.browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
      colorScheme: "dark",
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    const name = "a-very-long-release-coordinator";
    const actors = ["ada", name, ...Array.from({ length: 28 }, (_, i) => `agent-${i}`)].map((handle) => ({
      handle, display_name: handle, kind: "agent" as const,
    }));
    const data: CollabResponse = {
      since: "2026-12-05T15:00:00.000Z",
      until: "2026-12-12T15:00:00.000Z",
      actors,
      edges: [edge("ada", name, 22), edge(name, "ada", 5), ...actors.slice(2).map(({ handle }) => edge("ada", handle, 1))],
    };
    const requests: URLSearchParams[] = [];
    try {
      await web.signIn(page);
      await page.route("**/api/collab?**", (route) => route.fulfill({ json: data }));
      await page.route("**/api/collab/items?**", (route) => {
        const query = new URL(route.request().url()).searchParams;
        requests.push(query);
        return route.fulfill({ json: { ...Object.fromEntries(query), total: 0, items: [] } });
      });
      await page.goto(`${web.server.url}/#/collab`);
      await page.locator('button[aria-label="Focus on a participant"]').click();
      await page.getByRole("option", { name: `@${name}` }).click();
      const panel = page.getByRole("region", { name: `Dealings of @${name}` });
      await panel.getByRole("button", { name: /@ada/ }).first().click();
      await expect.poll(() => requests.length).toBe(1);
      await page.getByRole("button", { name: /The other way/ }).click();
      await expect.poll(() => requests.length).toBe(2);
      expect(requests.map((query) => Object.fromEntries(query))).toEqual([
        { since: data.since, until: data.until, from: name, to: "ada" },
        { since: data.since, until: data.until, from: "ada", to: name },
      ]);
      const box = await page.getByRole("heading", { name: `@ada → @${name} · 22` }).boundingBox();
      expect(box && box.x + box.width).toBeLessThanOrEqual(375);
      await page.getByRole("button", { name: "All lines" }).click();
      await page.getByRole("heading", { name: /Busiest connections/ }).waitFor();
      await page.route("**/api/collab?**", (route) => route.fulfill({ json: { ...data, actors: [], edges: [] } }));
      await page.getByRole("button", { name: "Today" }).click();
      await page.getByRole("heading", { name: "No visible interactions" }).waitFor();
    } finally {
      await context.close();
    }
  }, 30_000);
});
