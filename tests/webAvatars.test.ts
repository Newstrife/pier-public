import { expect } from "vitest";

import { describeWeb, webTest } from "./web/harness.ts";

const it = webTest.extend("picker", async ({ web }, { onCleanup }) => {
  const { api, browser, server, signIn, workspace } = web;
  const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, serviceWorkers: "block" });
  onCleanup(() => context.close());
  const handle = workspace.agent.handle;
  const path = `/api/conversations/%23${workspace.channelName}/messages`;
  await api("GET", path, undefined, workspace.agent.token);
  await api("POST", path, { content: "Hello from the pier." }, workspace.agent.token);
  await api("GET", path);
  await api("POST", path, { content: "Welcome!" });

  const page = await context.newPage();
  await signIn(page);
  const chat = await context.newPage();
  await chat.goto(`${server.url}/#/c/${workspace.channelName}`);
  const face = (name: string) => chat.locator(`[data-finger-avatar-trigger="${name}"]`).first();
  const person = face(workspace.owner.handle);
  const cat = face(handle);
  await cat.locator("[data-avatar-species]").waitFor();

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${server.url}/#/settings`);
  await page.getByRole("radio", { name: "Pixel Pier" }).click();
  const dialog = page.getByRole("dialog");
  const save = async () => {
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  return { page, person, cat, dialog, save };
});

describeWeb("Fixed portraits", () => {
  it("keeps a person's choice across tabs and themes until they reset it", async ({
    picker: { page, person, cat, dialog, save },
  }) => {
    await person.locator('[data-portrait="pier:blue-cap"]').waitFor();
    const change = page.getByRole("button", { name: "Change avatar", exact: true });
    await change.click();
    const girl = dialog.getByRole("button", { name: "Girl in a yellow hat" });
    await girl.click();
    expect(await dialog.locator("button[aria-pressed]").count()).toBe(12);
    expect(await dialog.getByRole("textbox").count()).toBe(0);
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await save();
    await person.locator('[data-portrait="pier:yellow-hat"]').waitFor();
    await page.reload();
    await change.click();
    expect(await girl.getAttribute("aria-pressed")).toBe("true");
    await dialog.getByRole("button", { name: "Reset to default" }).click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("radio", { name: "Letterpress" }).click();
    await cat.locator("[data-avatar-species]").waitFor();
    await person.locator('[data-portrait="pier:yellow-hat"]').waitFor();
    await change.click();
    await dialog.getByRole("button", { name: "Reset to default" }).click();
    await save();
    await person.locator("[data-human-avatar-palette]").waitFor();
  }, 45_000);

  it("lets an owner save and reset a cat while the chat stays open in another tab", async ({
    web: { server, workspace }, picker: { page, cat, dialog, save },
  }) => {
    const handle = workspace.agent.handle;
    const original = await cat.locator("[data-portrait]").getAttribute("data-portrait");
    await page.goto(`${server.url}/#/manage?section=agents`);
    const edit = page.getByRole("button", { name: `Change avatar for @${handle}` });
    await edit.click();
    const next = original === "pier:calico" ? "pier:bell" : "pier:calico";
    const choice = dialog.locator(`button:has([data-portrait="${next}"])`);
    await choice.click();
    expect(await dialog.locator("button[aria-pressed]").count()).toBe(12);
    expect(await dialog.locator('[data-portrait="pier:yellow-hat"]').count()).toBe(0);
    await save();
    await cat.locator(`[data-portrait="${next}"]`).waitFor();
    await page.reload();
    await edit.locator(`[data-portrait="${next}"]`).waitFor();
    await edit.click();
    expect(await choice.getAttribute("aria-pressed")).toBe("true");
    await dialog.getByRole("button", { name: "Reset to default" }).click();
    await save();
    await cat.locator(`[data-portrait="${original}"]`).waitFor();
  }, 45_000);
});
