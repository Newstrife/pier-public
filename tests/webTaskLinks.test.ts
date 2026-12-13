import { expect } from "vitest";

import type { DocResponse, SendMessageResponse, TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Task Links (T-591)", () => {
  it("shows where a Task came from and what it led to, centers another Task, and opens from a thread without losing its draft", { timeout: 90_000 }, async ({
    web: { api, browser, server, signIn, workspace },
  }) => {
    const { agent } = workspace;
    const channel = `#${workspace.channelName}`;
    const post = async (target: string, content: string) => {
      const path = `/api/conversations/${encodeURIComponent(target)}/messages`;
      await api("GET", `${path}?limit=50`).catch(() => undefined);
      return (await api<SendMessageResponse>("POST", path, { content })).message.conv_seq;
    };
    const asked = await post(channel, "Plan the phone app.");
    const { task: plan } = await api<TaskResponse>("POST", "/api/tasks", {
      title: "Plan the phone app",
      assignee: agent.handle,
      from_message: { target: channel, seq: asked },
    });
    const split = await post(plan.ref, "Two pieces follow.");
    const { task: piece } = await api<TaskResponse>("POST", "/api/tasks", {
      title: "Remind before the sign-in ends",
      assignee: agent.handle,
      from_message: { target: plan.ref, seq: split },
    });
    const { task: followUp } = await api<TaskResponse>("POST", "/api/tasks", {
      title: "Follow up on the reminder",
      assignee: agent.handle,
      brief: `After ${piece.ref} went live, the reminder shows twice.`,
    });

    // The longest status, so that a phone's graph box is as crowded as it gets.
    await api("PATCH", `/api/tasks/${piece.ref}`, { status: "in_progress" }, agent.token);
    // The piece asked its maker, who answered: its box says so, and opens its flow.
    await api("PATCH", `/api/tasks/${piece.ref}`, { status: "waiting", waiting_on: "answer", waiting_for: workspace.owner.handle, waiting_note: "A day before?" }, agent.token);
    await api("GET", `/api/conversations/${encodeURIComponent(piece.ref)}/messages?limit=50`);
    await api("POST", `/api/tasks/${piece.ref}/answer`, { answer: "A day before." });
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.goto(`${server.url}/#/t/${plan.ref}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "Links", exact: true }).click();
      await page.waitForURL(`**/#/t/${plan.ref}?v=links`);
      const view = page.locator(`[data-links="${plan.ref}"]`);
      // A layered graph first: the message above the plan, the piece below it, the follow-up dashed below the piece.
      const graph = view.locator("[data-links-graph]");
      await graph.locator(`[data-link-node="${followUp.ref}"]`).waitFor();
      const top = async (id: string) => (await graph.locator(`[data-link-node="${id}"]`).boundingBox())?.y ?? Number.NaN;
      expect(await top(`${channel}:${asked}`)).toBeLessThan(await top(plan.ref));
      expect(await top(plan.ref)).toBeLessThan(await top(piece.ref));
      expect(await top(piece.ref)).toBeLessThan(await top(followUp.ref));
      expect(await graph.locator(`[data-link-edge="${piece.ref} ${followUp.ref}"]`).getAttribute("stroke-dasharray")).toBe("5 4");
      expect(await graph.locator(`[data-link-edge="${plan.ref} ${piece.ref}"]`).getAttribute("stroke-dasharray")).toBeNull();
      const collab = graph.locator(`[data-link-collab="${piece.ref}"]`);
      expect(await collab.innerText()).toBe(`${workspace.owner.handle} → ${agent.handle} · 1 ask`);
      expect(await collab.getAttribute("title")).toContain(`asked ${workspace.owner.handle}: answered`);
      expect(await collab.getAttribute("href")).toBe(`#/t/${piece.ref}?v=flow`);
      // On a phone, ◎ stays inside its box.
      await page.setViewportSize({ width: 375, height: 812 });
      const box = graph.locator(`[data-link-node="${piece.ref}"]`);
      await expect.poll(async () => {
        const [card, center] = await Promise.all([box.boundingBox(), box.locator("[data-link-center]").boundingBox()]);
        return card !== null && center !== null && center.x >= card.x && center.x + center.width <= card.x + card.width;
      }).toBe(true);
      await page.setViewportSize({ width: 1280, height: 900 });
      await view.getByRole("button", { name: "Outline", exact: true }).click();
      const cameFrom = view.getByRole("region", { name: "Came from" });
      const ledTo = view.getByRole("region", { name: "Led to" });
      await ledTo.locator(`[data-link-item="${piece.ref}"]`).waitFor();
      expect(await cameFrom.locator(`[data-link-item="${channel}:${asked}"]`).innerText()).toContain("made from");
      const pieceItem = ledTo.locator(`[data-link-item="${piece.ref}"]`).first();
      expect(await pieceItem.getAttribute("data-link-named")).toBeNull();
      expect(await pieceItem.innerText()).toContain(`made here · ${plan.ref}:${split}`);
      expect(await pieceItem.locator(`[data-link-collab="${piece.ref}"]`).first().innerText()).toBe(`${workspace.owner.handle} → ${agent.handle} · asked ${workspace.owner.handle}: answered`);
      const named = ledTo.locator(`[data-link-item="${followUp.ref}"]`);
      expect(await named.getAttribute("data-link-named")).toBe("true");
      expect(await named.innerText()).toContain("brief names it");

      // ◎ puts the piece at the center: the plan is now what it came from.
      await pieceItem.locator(`[data-link-center="${piece.ref}"]`).first().click();
      await page.waitForURL(`**/#/t/${piece.ref}?v=links`);
      const recentered = page.locator(`[data-links="${piece.ref}"]`);
      await recentered.getByRole("region", { name: "Came from" }).locator(`[data-link-item="${plan.ref}"]`).waitFor();
      // A node opens what it is.
      await recentered.locator(`[data-link-node="${followUp.ref}"]`).getByRole("link", { name: followUp.ref, exact: true }).click();
      await expect.poll(() => page.url()).toContain(followUp.ref);

      // From the thread under the message the plan came from, beside its draft.
      await page.goto(`${server.url}/#/c/${encodeURIComponent(`${workspace.channelName}:${asked}`)}`, { waitUntil: "networkidle" });
      const reply = page.locator('textarea[aria-label="Reply…"]');
      await reply.fill("a draft to keep");
      await page.locator("[data-thread-links]").click();
      const fromThread = page.locator(`[data-links="${workspace.channelId}:${asked}"]`);
      const madeHere = fromThread.getByRole("region", { name: "Led to" }).locator(`[data-link-item="${plan.ref}"]`);
      await madeHere.waitFor();
      expect(await madeHere.innerText()).toContain("made here · reports here");
      expect(await reply.isVisible()).toBe(false);
      await page.locator("[data-thread-links]").click();
      expect(await reply.inputValue()).toBe("a draft to keep");
    } finally {
      await context.close();
    }
  });

  it("opens a Doc's Links: its Tasks under it drawn solid, and back to its text", { timeout: 90_000 }, async ({
    web: { api, browser, server, signIn, workspace },
  }) => {
    const { agent } = workspace;
    const { doc } = await api<DocResponse>("POST", "/api/docs", { title: "The phone route", content: "# The phone route\n\nDo A.\n" });
    const { task: part } = await api<TaskResponse>("POST", "/api/tasks", { title: "Fix the push", assignee: agent.handle, labels: { outcome: doc.ref } });
    const { task: named } = await api<TaskResponse>("POST", "/api/tasks", { title: "Only reads it", assignee: agent.handle, brief: `Background: ${doc.ref}.` });
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
    try {
      const page = await context.newPage();
      await signIn(page);
      // The Doc's text is not on screen in its Links, so it is not marked read there.
      const reads: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().includes(`/api/docs/${doc.ref}/read`)) reads.push(request.url());
      });
      await page.goto(`${server.url}/#/d/${doc.ref}?v=links`, { waitUntil: "networkidle" });
      const graph = page.locator(`[data-links="${doc.ref}"] [data-links-graph]`);
      await graph.locator(`[data-link-node="${named.ref}"]`).waitFor();
      expect(await graph.locator(`[data-link-edge="${doc.ref} ${part.ref}"]`).getAttribute("stroke-dasharray")).toBeNull();
      expect(await graph.locator(`[data-link-edge="${doc.ref} ${named.ref}"]`).getAttribute("stroke-dasharray")).toBe("5 4");
      await page.waitForTimeout(1_000);
      expect(reads).toEqual([]);
      await page.locator("header[data-doc-toolbar]").getByRole("link", { name: "Text", exact: true }).click();
      await page.waitForURL(`**/#/d/${doc.ref}`);
      await page.locator("[data-doc-article]").waitFor();
      await expect.poll(() => reads.length).toBeGreaterThan(0);
      await page.locator("header[data-doc-toolbar]").getByRole("link", { name: "Links", exact: true }).click();
      await page.waitForURL(`**/#/d/${doc.ref}?v=links`);
      await graph.locator(`[data-link-node="${part.ref}"]`).waitFor();
      // Public preview from the Links view shows the preview, not the graph.
      await page.getByRole("button", { name: `More actions for ${doc.ref}` }).click();
      await page.getByRole("menuitem", { name: "Public preview" }).click();
      await page.waitForURL(`**/#/d/${doc.ref}`);
      await page.getByLabel("Public Markdown body").waitFor();
      expect(await graph.count()).toBe(0);
    } finally {
      await context.close();
    }
  });

  it("follows the reader through a Doc's sections again after its Links", { timeout: 60_000 }, async ({ web: { api, browser, server, signIn } }) => {
    const filler = Array.from({ length: 30 }, (_, line) => `Line ${line} of this part.`).join("\n\n");
    const content = ["# A long route", ...["First", "Second", "Third", "Last"].map((part) => `## ${part} part\n\n${filler}`)].join("\n\n");
    const { doc } = await api<DocResponse>("POST", "/api/docs", { title: "A long route", content });
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.goto(`${server.url}/#/d/${doc.ref}?v=links`, { waitUntil: "networkidle" });
      await page.locator(`[data-links="${doc.ref}"]`).waitFor();
      await page.locator("header[data-doc-toolbar]").getByRole("link", { name: "Text", exact: true }).click();
      const article = page.locator("[data-doc-article]");
      await article.waitFor();
      await article.hover();
      await page.mouse.wheel(0, 20_000);
      await expect.poll(() => page.locator('[aria-current="location"]').first().innerText()).toBe("Last part");
    } finally {
      await context.close();
    }
  });

  it("keeps a phone's way back to Activity across a Doc's Links and Text", { timeout: 60_000 }, async ({ web: { api, browser, server, signIn } }) => {
    const { doc } = await api<DocResponse>("POST", "/api/docs", { title: "Opened from Activity", content: "# Opened from Activity\n" });
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.goto(`${server.url}/#/activity`, { waitUntil: "networkidle" });
      // As Activity opens a row (`openFrom`).
      await page.evaluate(`history.pushState({ pierBack: "#/activity" }, "", "#/d/${doc.ref}"); dispatchEvent(new PopStateEvent("popstate"))`);
      const back = page.getByRole("link", { name: "Back to Activity" });
      await back.waitFor();
      for (const [view, hash] of [["Links", `#/d/${doc.ref}?v=links`], ["Text", `#/d/${doc.ref}`]] as const) {
        await page.getByRole("button", { name: `More actions for ${doc.ref}` }).click();
        await page.getByRole("menuitem", { name: view, exact: true }).click();
        await expect.poll(() => new URL(page.url()).hash).toBe(hash);
        await back.waitFor();
      }
    } finally {
      await context.close();
    }
  });
});
