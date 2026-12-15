import type { Locator } from "playwright";
import { expect } from "vitest";

import type { DocCommentResponse, DocResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

describeWeb("Comparing a changed Doc quote", () => {
  for (const phone of [false, true]) {
    it(`opens the original edit from a comment on ${phone ? "a phone" : "desktop"} and keeps replies intact`, async ({ web }) => {
      const { api, browser, server, signIn, workspace } = web;
      const quote = "Monday.\n\nCheck after lunch.";
      const updated = "Wednesday.\n\nCheck before lunch.";
      const { doc } = await api<DocResponse>("POST", "/api/docs", {
        title: "Release", content: `## Timing\n\nShip on ${quote}\n\nRemove me.`,
      });
      const path = `/api/docs/${doc.ref}`;
      const { comment } = await api<DocCommentResponse>("POST", `${path}/comments`, { quote, body: "Can we reschedule?" });
      const { comment: deleted } = await api<DocCommentResponse>("POST", `${path}/comments`, { quote: "Remove me.", body: "Cut this." });
      const agent = workspace.agent.token;
      await api("GET", `${path}/comments`, undefined, agent);
      await api("POST", `${path}/edits`, { edits: [{ old_text: quote, new_text: updated }] }, agent);
      await api("POST", `${path}/edits`, { edits: [{ old_text: "Remove me.", new_text: "" }] });
      await api("POST", `${path}/edits`, { edits: [{ old_text: "Wednesday", new_text: "Friday" }] });

      const context = await browser.newContext({
        serviceWorkers: "block",
        viewport: phone ? { width: 375, height: 812 } : { width: 1280, height: 800 },
        isMobile: phone,
        hasTouch: phone,
      });
      try {
        const page = await context.newPage();
        const press = (target: Locator) => phone ? target.tap() : target.click();
        await signIn(page);
        let requests = 0;
        await page.route(`**${path}/comments/*/change`, async (route) => {
          requests += 1;
          if (requests === 1) await route.fulfill({ status: 500, json: { error: { code: "INTERNAL", message: "Try again." } } });
          else await route.continue();
        });
        await page.goto(`${server.url}/#/d/${doc.ref}`, { waitUntil: "networkidle" });
        // The count shows once the comments have loaded, and a wide page decides then whether they start open:
        // asking before that and pressing after it would close them again.
        const commentsButton = page.getByRole("button", { name: /^Comments\s*\d/ });
        await commentsButton.waitFor();
        if ((await commentsButton.getAttribute("aria-pressed")) !== "true") await press(commentsButton);
        const thread = page.locator(`#doc-comment-${comment.number}`);
        const toggle = thread.getByRole("button", { name: "The text changed in version 2." });
        await toggle.waitFor();
        expect(requests).toBe(0);
        await press(thread.getByRole("button", { name: "Reply", exact: true }));
        await thread.locator("input").fill("Keep this reply.");
        await press(toggle);
        await press(thread.getByRole("button", { name: "Try again" }));
        await thread.getByText(`After · v2 · @${workspace.agent.handle}`).waitFor();
        expect(await thread.locator("del").allTextContents()).toEqual(["Monday", "after"]);
        expect(await thread.locator("ins").allTextContents()).toEqual(["Wednesday", "before"]);
        expect(await thread.getByText("Before · v1").isVisible()).toBe(true);
        expect(await toggle.getAttribute("aria-expanded")).toBe("true");
        expect(await thread.locator("input").inputValue()).toBe("Keep this reply.");
        await press(toggle);
        await thread.locator("ins").first().waitFor({ state: "detached" });
        await press(toggle);
        await thread.locator("ins").first().waitFor();
        expect(requests).toBe(2);
        const removed = page.locator(`#doc-comment-${deleted.number}`);
        await press(removed.getByRole("button", { name: "The text changed in version 3." }));
        await removed.getByText("This passage was removed.").waitFor();
        expect(await removed.locator("del").textContent()).toBe("Remove me.");
        expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
      } finally {
        await context.close();
      }
    }, 90_000);
  }
});
