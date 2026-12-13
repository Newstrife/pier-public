import { expect } from "vitest";

import type { RunnersResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Owner settings", () => {
  it("changes the time zone and chime together and saves, disables and resets a computer's idle timer", async ({
    web: { api, browser, server, signIn, workspace },
  }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: "UTC" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const inFlight = new Set<unknown>();
    page.on("request", (request) => inFlight.add(request));
    page.on("requestfinished", (request) => inFlight.delete(request));
    page.on("requestfailed", (request) => inFlight.delete(request));
    // A read that waited for another of the same list starts as that one ends, so nothing in flight has to hold
    // across two frames of the page before it counts.
    const networkSettled = async (): Promise<void> => {
      for (;;) {
        await expect.poll(() => inFlight.size).toBe(0);
        await page.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))");
        if (inFlight.size === 0) return;
      }
    };
    try {
      await signIn(page);
      // The initial request for a session returns 401 before the sign-in form appears.
      page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") errors.push(message.text());
      });
      await page.locator('nav[aria-label="Conversations"]').getByRole("button", { name: `@${workspace.owner.handle}` }).click();
      await page.getByRole("menuitem", { name: "Settings" }).click();
      await page.getByRole("heading", { name: "Settings" }).waitFor();
      expect(page.url()).toBe(`${server.url}/#/settings`);
      expect(await page.title()).toContain("Pier");
      expect(await page.locator("vite-error-overlay").count()).toBe(0);
      const zone = page.getByRole("button", { name: "Time zone" });
      await zone.click();
      await page.getByRole("option", { name: "Asia/Shanghai" }).click();
      const chime = page.getByRole("switch", { name: "Harbour chime" });
      await chime.click();
      expect(await chime.getAttribute("aria-checked")).toBe("true");

      const idle = page.getByRole("textbox", { name: /^Idle minutes on / });
      const save = page.getByRole("button", { name: "Save", exact: true });
      await idle.fill("10081");
      await page.getByRole("alert").filter({ hasText: "10080" }).waitFor();
      expect(await save.isDisabled()).toBe(true);
      for (const minutes of ["15", "0", ""]) {
        await idle.fill(minutes);
        const saved = page.waitForResponse((response) =>
          response.request().method() === "PATCH" && response.url().endsWith(`/api/runners/${workspace.runnerId}`),
        );
        // The server announces the change and the page reads its Runs and computers again. WebKit logs a fetch that a
        // reload cancels as a console error, so the reload waits for those reads to finish.
        const refreshed = page.waitForResponse((response) =>
          response.request().method() === "GET" && response.url().endsWith("/api/runs"),
        );
        await save.click();
        expect((await saved).status()).toBe(200);
        expect((await api<RunnersResponse>("GET", "/api/runners")).runners[0]?.idle_stop_minutes)
          .toBe(minutes === "" ? null : Number(minutes));
        await refreshed;
        await networkSettled();
        await page.reload({ waitUntil: "networkidle" });
        expect(await idle.inputValue()).toBe(minutes);
        expect(await save.isDisabled()).toBe(true);
      }
      expect(await zone.textContent()).toContain("Asia/Shanghai");
      expect(await chime.getAttribute("aria-checked")).toBe("true");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }, 45_000);

  it("opens each existing Manage section, including an empty schedule, from a phone", async ({
    web: { browser, signIn },
  }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    try {
      await signIn(page);
      await page.locator('nav[aria-label="Workspace"]').getByRole("button", { name: /^More\b/ }).click();
      await page.getByRole("menuitem", { name: "Settings" }).click();
      const links = page.getByRole("region", { name: "Manage" });
      for (const [link, section] of [["Agents", "agents"], ["Computers", "computers"], ["Channels", "channels"], ["Repeating wakes", "repeating-wakes"]] as const) {
        await links.getByRole("link", { name: new RegExp(`^${link}`) }).click();
        const target = page.locator(`#manage-${section}`);
        await target.waitFor();
        await expect.poll(() => page.evaluate("document.activeElement.id")).toBe(`manage-${section}`);
        if (section === "channels") await page.locator("#manage-channels-body").waitFor();
        if (section === "repeating-wakes") expect(await target.textContent()).toContain("No repeating wakes");
        await page.goBack();
        await links.waitFor();
      }
    } finally {
      await context.close();
    }
  }, 45_000);
});
