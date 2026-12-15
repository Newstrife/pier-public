import { expect } from "vitest";

import type { TaskFlowResponse, TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Task Flow in its Map (T-502, T-679)", () => {
  it("shows the lanes on a phone and in the Board, links to the request, and keeps waits when turns are unavailable", { timeout: 90_000 }, async ({
    web: { api, browser, server, signIn, workspace },
  }) => {
    const { agent, owner } = workspace;
    const { task } = await api<TaskResponse>("POST", "/api/tasks", { title: "Choose the release date", assignee: agent.handle });
    const path = `/api/tasks/${task.ref}`;
    await api("PATCH", path, { status: "in_progress" }, agent.token);
    const note = "Which day should we ship?";
    await api("PATCH", path, { status: "waiting", waiting_for: owner.handle, waiting_on: "answer", waiting_note: note }, agent.token);
    const flow = await api<TaskFlowResponse>("GET", path + "/flow");
    const ask = flow.nodes.find((node) => node.changes.some((change) => change.kind === "asked"))!;
    const start = Date.parse(flow.created_at);
    const at = (minute: number) => new Date(start + 60_000 * minute).toISOString();
    // Stretch the real fixture's clock so that both the waiting and the gap are visible.
    const replay: TaskFlowResponse = {
      ...flow,
      now: at(20),
      current: { ...flow.current, since: at(15) },
      nodes: flow.nodes.map((node) => ({ ...node, at: at(node.seq === ask.seq ? 15 : 0) })),
      stretches: flow.stretches.map((stretch) => stretch.from_seq === ask.seq
        ? { ...stretch, from: at(15) }
        : { ...stretch, from: at(0), to: at(15) }),
    };
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true });
    try {
      const page = await context.newPage();
      await signIn(page);
      await page.route("**" + path + "/flow", (route) => route.fulfill({ json: replay }));
      const requests: (string | null)[] = [];
      let offline = false;
      await page.route("**/api/debug/traces**", (route) => {
        requests.push(new URL(route.request().url()).searchParams.get("conversation_id"));
        if (offline) return route.fulfill({ status: 503, json: { message: "Unavailable" } });
        const turn = { conversation_id: task.workroom_conversation_id, agent_handle: agent.handle, run_id: "run", turn_seq: 1 };
        const traces = [{ ...turn, at: at(5), step: "turn_end" }, { ...turn, at: at(1), step: "turn_start" }];
        return route.fulfill({ json: { traces, next_before: null } });
      });
      const section = page.getByRole("region", { name: `Flow of ${task.ref}` });
      // The Flow is folded into the Map (T-679), under where the Task is now; the fold stays as it was left.
      const open = async () => {
        await page.getByRole("button", { name: "Map", exact: true }).click();
        await page.getByRole("region", { name: `Where ${task.ref} is now` }).getByRole("heading", { name: /Waiting for your answer for 5m/ }).waitFor();
        const fold = page.locator('[data-map-fold="flow"]');
        if (!(await fold.evaluate((el) => el.hasAttribute("open")))) await fold.locator("summary").click();
        await section.waitFor();
        expect(await section.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      };
      await page.goto(`${server.url}/#/t/${task.ref}`, { waitUntil: "networkidle" });
      expect(requests).toEqual([]);
      await open();
      const gap = section.getByRole("button", { name: /Longest gap.*10m/ });
      await gap.waitFor();
      expect(requests.length).toBeGreaterThan(0);
      expect(new Set(requests)).toEqual(new Set([task.workroom_conversation_id]));
      expect(await section.getByText("4m", { exact: true }).isVisible()).toBe(true);
      expect(await section.getByText(note).count()).toBe(0);
      await gap.click();
      expect(await section.locator("li:focus").innerText()).toContain("Longest gap");
      await section.getByRole("link", { name: /Longest wait/ }).click();
      await page.waitForURL(`**/#/t/${task.ref}?m=${ask.seq}`);
      await section.waitFor({ state: "hidden" });

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${server.url}/#/board?task=${task.ref}`, { waitUntil: "networkidle" });
      await open();
      await gap.waitFor();
      offline = true;
      await page.reload({ waitUntil: "networkidle" });
      await open();
      await section.getByText("Unknown", { exact: true }).waitFor();
      expect(await section.getByText("15m", { exact: true }).first().isVisible()).toBe(true);
      expect(await section.getByRole("link", { name: /Longest wait/ }).isVisible()).toBe(true);
      expect(await gap.count()).toBe(0);
    } finally {
      await context.close();
    }
  });
});
