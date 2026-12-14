/**
 * The `Remote MCP grants` section of Agent Details in WebKit (T-602): the owner sees what an agent may call of a remote
 * MCP server, in one Task and everywhere, and ends each with Revoke. `PIER_SHOTS=<dir>` saves screenshots there.
 */

import { join } from "node:path";

import type { Page } from "playwright";
import { expect } from "vitest";

import { RUN_ID_HEADER, type TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { startRun } from "../packages/server/src/db/testing.ts";
import { createMcpConnections, sentryConnection } from "../packages/server/src/mcp/connections.ts";

import { describeWeb, webTests } from "./web/harness.ts";

const it = webTests({ mcp: createMcpConnections([sentryConnection({ organization: "acme", project: "web", token: "sntryu_test", tools: ["find_issues", "get_issue", "whoami"] })]) });

const shots = process.env.PIER_SHOTS;
const shoot = async (page: Page, name: string): Promise<void> => {
  if (shots !== undefined) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
};

describeWeb("an agent's grants to call a remote MCP server, on its page (T-602)", () => {
  let taskRef: string;

  it.beforeAll(async ({ web: { api, database, server, workspace } }) => {
    // A Task the agent has, whose own Run asks twice; the owner approves each: one grant everywhere, one for the Task.
    const { task } = await api<TaskResponse>("POST", "/api/tasks", { title: "Look into the errors", home: `#${workspace.channelName}`, assignee: workspace.agent.handle });
    taskRef = task.ref;
    const run = await database.db.transaction((tx) => startRun(tx, workspace, { taskId: task.id, targetConversationId: task.workroom_conversation_id, status: "running" }));
    const asRun = async (body: unknown): Promise<TaskResponse> => {
      const response = await fetch(`${server.url}/api/tasks/${task.ref}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${run.asRun.token}`, [RUN_ID_HEADER]: run.asRun.runId, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`The Run's request failed (${response.status}): ${await response.text()}`);
      return (await response.json()) as TaskResponse;
    };
    await asRun({ status: "in_progress" });
    for (const action of [{ tools: ["get_issue"], for_agent: true }, { tools: ["find_issues", "whoami"] }]) {
      const asked = await asRun({ status: "waiting", waiting_on: "approval", waiting_action: { kind: "grant_mcp", connection: "sentry", ...action } });
      await api("POST", `/api/tasks/${task.ref}/approve`, { waiting_event_id: asked.task.waiting_event_id });
    }
  });

  it("shows both grants to the owner, and ends each with Revoke", async ({ web: { browser, server, signIn, workspace } }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    try {
      await signIn(page);
      await page.goto(`${server.url}/#/dm/${workspace.agent.handle}?details=1`, { waitUntil: "networkidle" });
      const section = page.getByRole("region", { name: "Remote MCP grants" });
      const rows = section.locator("[data-mcp-grant]");
      await expect.poll(() => rows.count()).toBe(2);
      await section.scrollIntoViewIfNeeded();
      // The one for everywhere first, then the Task's, each with its tools and never the credential.
      expect(await rows.nth(0).textContent()).toContain("Sentry (acme/web)");
      expect(await rows.nth(0).textContent()).toContain("Everywhere it works");
      expect(await rows.nth(0).textContent()).toContain("get_issue");
      expect(await rows.nth(1).textContent()).toContain(`In ${taskRef}`);
      expect(await rows.nth(1).textContent()).toContain("find_issues, whoami");
      expect(await section.textContent()).not.toContain("sntryu_test");
      await shoot(page, "1-grants");

      // Revoke… says what ends before anything does; Keep leaves it.
      await rows.nth(0).getByRole("button", { name: "Revoke…" }).click();
      await expect.poll(() => rows.nth(0).textContent()).toContain(`@${workspace.agent.handle} can no longer call get_issue everywhere it works`);
      await shoot(page, "2-confirm");
      await rows.nth(0).getByRole("button", { name: "Keep" }).click();
      expect(await rows.count()).toBe(2);

      await rows.nth(0).getByRole("button", { name: "Revoke…" }).click();
      await rows.nth(0).getByRole("button", { name: "Revoke", exact: true }).click();
      await expect.poll(() => rows.count()).toBe(1);
      expect(await rows.nth(0).textContent()).toContain(`In ${taskRef}`);

      await rows.nth(0).getByRole("button", { name: "Revoke…" }).click();
      await rows.nth(0).getByRole("button", { name: "Revoke", exact: true }).click();
      await expect.poll(() => section.textContent()).toContain("None. It asks for one in a Task it has");
      await shoot(page, "3-none");
    } finally {
      await context.close();
    }
  });
});
