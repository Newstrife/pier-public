import { expect } from "vitest";

import type { TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("All context of a request (T-691)", () => {
  it("opens what an approval cites, whole, approves it from the view, and closes on a cited link", { timeout: 60_000 }, async ({ web }) => {
    const { api, browser, server, signIn, workspace } = web;
    const { owner, agent } = workspace;
    const other = (await api<TaskResponse>("POST", "/api/tasks", { title: "Ship the webhook doorbell" })).task.ref;
    const ref = (await api<TaskResponse>("POST", "/api/tasks", { title: "Plan the GitHub App", assignee: agent.handle })).task.ref;
    await api("PATCH", `/api/tasks/${ref}`, { status: "in_progress" }, agent.token);
    const plan = await api<{ message: { conv_seq: number } }>(
      "POST",
      `/api/conversations/${ref}/messages`,
      { content: "The plan: one secret, one endpoint before sign-in, no new table.", force: true },
      agent.token,
    );
    const seq = plan.message.conv_seq;
    await api(
      "PATCH",
      `/api/tasks/${ref}`,
      { status: "waiting", waiting_on: "approval", waiting_for: owner.handle, waiting_note: `Approve the plan? It is \`${ref}:${seq}\`; ${other} follows.` },
      agent.token,
    );

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.goto(`${server.url}/#/t/${ref}`, { waitUntil: "networkidle" });
      await page.locator(`[data-all-context="${ref}"]`).first().click();
      const view = page.locator(`[data-decision-context="${ref}"]`);
      await view.waitFor();

      // The message named in code, opened with who wrote it; the other Task with its title; the request whole.
      const cited = view.locator(`[data-cited="${ref}:${seq}"]`);
      await cited.getByText("one endpoint before sign-in", { exact: false }).waitFor();
      expect(await cited.innerText()).toContain(agent.handle);
      await view.locator(`[data-cited="${other}"]`).getByText("Ship the webhook doorbell").waitFor();
      expect(await view.locator(`[data-decision-request="${ref}"]`).innerText()).toContain(`${other} follows.`);

      await view.getByRole("button", { name: "Approve…" }).click();
      await view.getByRole("textbox", { name: "Note with the approval" }).fill("Go ahead");
      await view.getByRole("button", { name: "Approve", exact: true }).click();
      await expect.poll(async () => (await api<TaskResponse>("GET", `/api/tasks/${ref}`)).task.status).toBe("in_progress");
      await view.getByText("Nothing waits on you here now", { exact: false }).waitFor();

      // What was decided on stays shown; following a cited link closes the view on what it opened.
      await view.locator(`[data-cited="${ref}:${seq}"]`).waitFor();
      await view.locator(`[data-cited="${other}"] a`).first().click();
      await expect.poll(() => view.count()).toBe(0);
      expect(decodeURIComponent(page.url())).toContain(other);
    } finally {
      await context.close();
    }
  });
});
