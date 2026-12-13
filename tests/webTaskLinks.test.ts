import { expect } from "vitest";

import type { SendMessageResponse, TaskResponse } from "../packages/shared/src/protocol/index.ts";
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
});
