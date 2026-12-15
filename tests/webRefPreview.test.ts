/**
 * The card over a reference tag, and `D-n §k「heading」` landing on that heading (T-556), in WebKit: what a member
 * may read shows its title and state, what they may not shows nothing of it, a card marks nothing read, a touch
 * screen shows the card on the first tap and opens it from there.
 */

import { expect } from "vitest";

import type { DocResponse, MessageDto, ReadMessagesResponse, TaskResponse } from "../packages/shared/src/protocol/index.ts";
import * as schema from "../packages/server/src/db/schema.ts";
import { createActor } from "../packages/server/src/db/testing.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

const SECRET = "Quarterly vault inventory";

describeWeb("Reference cards and section links (T-556)", () => {
  let memberToken = "";
  let visible = "";
  let hidden = "";
  let docRef = "";
  let designSeq = 0;
  let channel = "";

  it.beforeAll(async ({ web: { api, database, workspace } }) => {
    const member = await database.db.transaction(async (tx) => {
      const created = await createActor(tx, "human", { role: "member" });
      await tx.insert(schema.conversationMembers).values({ conversationId: workspace.channelId, actorId: created.id });
      return created;
    });
    memberToken = member.token;
    channel = `#${workspace.channelName}`;
    // The member is in #design and has read none of it; the owner's #vault is not theirs.
    await api("POST", "/api/channels", { name: "design", private: false, members: [member.handle] });
    await api("POST", "/api/channels", { name: "vault", private: true, members: [] });
    const design = await api<{ message: MessageDto }>("POST", `/api/conversations/${encodeURIComponent("#design")}/messages`, {
      content: "TL;DR: Ship the darker toolbar.\n\nDetails follow.",
    });
    designSeq = design.message.conv_seq;
    visible = (await api<TaskResponse>("POST", "/api/tasks", { title: "Polish the toolbar", home: channel })).task.ref;
    hidden = (await api<TaskResponse>("POST", "/api/tasks", { title: SECRET, home: "#vault" })).task.ref;
    const filler = "Text.\n\n".repeat(40);
    // "Scope" was §2 when it was cited; a section added above makes it §3.
    docRef = (
      await api<DocResponse>("POST", "/api/docs", {
        title: "Toolbar plan",
        content: `# Toolbar plan\n\n## Goals\n\n${filler}## Added later\n\n${filler}## Scope\n\n${filler}## End\n\nDone.`,
      })
    ).doc.ref;
    await api("POST", `/api/conversations/${encodeURIComponent(channel)}/messages`, {
      content: `See ${visible}, ${hidden}, ${docRef} §2「Scope」, ${docRef} §2「Gone」 and #design:${designSeq}.`,
    });
  }, 60_000);

  it("shows what a member may read, nothing of what they may not, and marks nothing read", async ({ web: { api, browser, server, signIn } }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
    const page = await context.newPage();
    const readOfDesign = async () =>
      (await api<ReadMessagesResponse>("GET", `/api/conversations/${encodeURIComponent("#design")}/messages?peek=true&limit=1`, undefined, memberToken))
        .last_read_seq;
    try {
      await signIn(page, memberToken);
      await page.goto(`${server.url}/#/c/${encodeURIComponent(channel.slice(1))}`);
      const card = page.locator("[data-ref-preview]");
      const hover = async (ref: string) => {
        await page.mouse.move(0, 0);
        await card.waitFor({ state: "detached" }).catch(() => undefined);
        await page.locator(`main [data-pier-ref="${ref}"]`).first().hover();
        await card.waitFor();
        return card;
      };

      expect(await (await hover(visible)).innerText()).toMatch(/To do[\s\S]*Polish the toolbar/);
      const secret = await hover(hidden);
      await expect.poll(() => secret.innerText()).toContain("Not found, or not visible to you");
      expect(await page.content()).not.toContain(SECRET);

      const before = await readOfDesign();
      const message = await hover(`#design:${designSeq}`);
      await expect.poll(() => message.innerText()).toContain(`Message ${designSeq} · @`);
      expect(await message.innerText()).toContain("Ship the darker toolbar.");
      expect(await readOfDesign()).toBe(before);

      // The heading wins over the number, and the card says where it opens.
      const section = await hover(`${docRef} §2`);
      await expect.poll(() => section.innerText()).toContain("§3 Scope (written as §2)");

      // Clicked, it opens beside the channel at that heading.
      await page.locator(`main [data-pier-ref="${docRef} §2"]`).first().click();
      const pane = page.getByRole("complementary", { name: `Details of ${docRef}` }).or(page.locator(`[aria-label="Details of ${docRef}"]`));
      const scope = pane.locator('[data-doc-heading="scope"]');
      await scope.waitFor();
      await expect.poll(async () => (await scope.boundingBox())?.y ?? 9_999).toBeLessThan(400);
      expect(await page.locator("[data-doc-section-note]").count()).toBe(0);

      // A heading no longer there falls back to the number, and says so where the page is.
      await page.goto(`${server.url}/#/d/${docRef}?section=%C2%A72&heading=Gone`);
      const note = page.locator("[data-doc-section-note]");
      await note.waitFor();
      expect(await note.innerText()).toContain("“Gone” is not a heading here now; showing §2 “Added later” instead.");
      expect(await note.isVisible()).toBe(true);
      const box = await note.boundingBox();
      expect(box !== null && box.y >= 0 && box.y < 800).toBe(true);
    } finally {
      await context.close();
    }
  }, 60_000);

  it("shows the card on the first tap of a touch screen and opens the reference from it", async ({ web: { browser, server, signIn } }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await signIn(page, memberToken);
      await page.goto(`${server.url}/#/c/${encodeURIComponent(channel.slice(1))}`);
      const tag = page.locator(`main [data-pier-ref="${visible}"]`).first();
      await tag.tap();
      const card = page.locator(`[data-ref-preview="${visible}"]`);
      // The card says Loading… until the reference's title has come.
      await card.getByText("Polish the toolbar").waitFor();
      expect(page.url()).not.toContain(`/t/${visible}`);
      await card.getByRole("link", { name: "Open" }).tap();
      // In a channel a Task opens beside it, as a tap on the tag did before the card.
      await expect.poll(() => page.url()).toContain(`task=${visible}`);
    } finally {
      await context.close();
    }
  }, 60_000);
});
