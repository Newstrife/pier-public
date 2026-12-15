import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { createConversation, createPgliteDatabase, seedWorkspace, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient, type WebSessionCaller } from "../http/testing.ts";
import { publicDocRefsOf, type PublicDocLinks } from "./publicDocRefs.ts";
import { renderPublicPreviewDocument, renderPublicPreviewText } from "./publicMarkdown.ts";

const LINKS: PublicDocLinks = new Map([[97, { title: "Article <one> & \"more\"", path: "/p/tok97" }]]);

describe("Doc references on a public page, rendered", () => {
  const content = [
    "Read D-97 first, then D-98.",
    "",
    "Written as code: `D-97`, a message D-97:3, a Task T-5, and [a label with D-98](https://example.com).",
    "",
    "```",
    "D-98 in a code block",
    "```",
  ].join("\n");

  it("links a live Doc with its public title and shows the rest as [unavailable], leaving code, links and other references as written", () => {
    const html = renderPublicPreviewDocument({ title: "Index", content, byline: null }, LINKS);
    expect(html).toContain(
      'Read <a class="pub-doc-link" href="/p/tok97">Article &lt;one&gt; &amp; &quot;more&quot;</a> first, then <span class="pub-doc-unavailable">[unavailable]</span>.',
    );
    expect(html).toContain("<code>D-97</code>");
    expect(html).toContain("a message D-97:3, a Task T-5");
    expect(html).toContain('<span class="pub-link">a label with D-98</span>');
    expect(html).toContain("D-98 in a code block");
    // Only the references in prose are replaced: no other `<a href>` to a page appears.
    expect(html.match(/<a [^>]*href="\/p\//g)).toHaveLength(1);

    const text = renderPublicPreviewText({ title: "Index", content, byline: null }, LINKS);
    expect(text).toContain('Read Article <one> & "more" (/p/tok97) first, then [unavailable].');
    expect(text).toContain("`D-97`");
  });

  it("shows no Doc number when nothing is live, in headings, the table of contents and its anchors too", () => {
    const sections = ["# D-98", "", "## D-99 overview", "", "Text.", "", "## Next", "", "More.", "", "## Last", "", "End."].join("\n");
    for (const links of [new Map(), undefined]) {
      const html = renderPublicPreviewDocument({ title: "Index", content: `D-98 and D-99\n\n${sections}`, byline: null }, links);
      const text = renderPublicPreviewText({ title: "Index", content: `D-98 and D-99\n\n${sections}`, byline: null }, links);
      for (const page of [html, text]) {
        expect(page).not.toMatch(/D-9[89]/);
        expect(page.toLowerCase()).not.toMatch(/d-9[89]/);
      }
      expect(html).toContain("[unavailable] overview");
      expect(text).toContain("[unavailable] overview");
    }
  });

  it("lists each reference once, in order, with the line it first appears on", () => {
    expect(publicDocRefsOf("Intro.\n\n- D-12 and D-3\n- D-12 again\n\n`D-40`")).toEqual([
      { number: 12, line: 3 },
      { number: 3, line: 3 },
    ]);
    expect(publicDocRefsOf("No references, GPT-4 and pier/D-2 and D-0.")).toEqual([]);
  });

  it("finds a reference spelled with Markdown escapes or character references, as the page renders it", () => {
    const escaped = "Escaped D\\-97, encoded D&#45;97.";
    expect(publicDocRefsOf(escaped)).toEqual([{ number: 97, line: 1 }]);
    const html = renderPublicPreviewDocument({ title: "Index", content: escaped, byline: null }, LINKS);
    expect(html.match(/<a class="pub-doc-link" href="\/p\/tok97">/g)).toHaveLength(2);
  });
});

describe("Doc references on a public page, read live", () => {
  let database: Database;
  let app: ReturnType<typeof createApp>;
  let api: ApiClient;
  let workspace: Workspace;
  let ownerWeb: WebSessionCaller;

  beforeAll(async () => {
    database = await createPgliteDatabase();
    app = createApp({ db: database.db, isDraining: () => false });
    api = apiClient(app);
    workspace = await database.db.transaction(seedWorkspace);
    ownerWeb = await api.webLogin(workspace.owner);
  });
  afterAll(async () => {
    await database.close();
  });

  async function doc(home?: string): Promise<string> {
    const created = await api.createDoc(workspace.owner, { title: "Internal title", content: "Internal notes", ...(home === undefined ? {} : { home }) });
    expect(created.status).toBe(201);
    return created.body.doc.ref;
  }

  /** Saves the draft and publishes it as the owner; returns the live address. */
  async function publish(ref: string, title: string, content: string): Promise<string> {
    const before = (await api.docPublication(ownerWeb, ref)).body;
    const saved = await api.saveDocPublicationDraft(workspace.owner, ref, { title, content, expected_revision: before.draft?.revision ?? 0 });
    expect(saved.status).toBe(200);
    const draft = saved.body.draft!;
    const published = await api.publishDocPreview(ownerWeb, ref, {
      draft_revision: draft.revision,
      content_sha256: draft.content_sha256,
      approval_nonce: draft.approval_nonce,
      acknowledged_warnings_sha256: draft.preflight.warnings_sha256,
    });
    expect(published.error).toBeUndefined();
    return published.body.public_link!.path!;
  }

  const page = async (path: string): Promise<{ readonly html: string; readonly text: string }> => ({
    html: await (await app.request(path)).text(),
    text: await (await app.request(`${path}.txt`)).text(),
  });

  it("follows the target's publishing, retitling, revoking and publishing again, in HTML and plain text", async () => {
    const article = await doc();
    const index = await doc();
    const missing = "D-987654";
    let articlePath = await publish(article, "First title", "The article.");
    const indexPath = await publish(index, "Contents", `- ${article}\n- ${missing}`);

    let shown = await page(indexPath);
    expect(shown.html).toContain(`<a class="pub-doc-link" href="${articlePath}">First title</a>`);
    expect(shown.text).toContain(`- First title (${articlePath})`);
    expect(shown.html).toContain('<span class="pub-doc-unavailable">[unavailable]</span>');

    // A new edition keeps the address and brings its new title.
    expect(await publish(article, "Second title", "The article, revised.")).toBe(articlePath);
    shown = await page(indexPath);
    expect(shown.html).toContain(`href="${articlePath}">Second title</a>`);
    expect(shown.text).toContain(`Second title (${articlePath})`);
    expect(shown.html).not.toContain("First title");

    // Revoked: no link, no address, no number.
    expect((await api.revokeDocPublicLink(ownerWeb, article)).status).toBe(200);
    shown = await page(indexPath);
    for (const each of [shown.html, shown.text]) {
      expect(each).not.toContain(articlePath);
      expect(each).not.toContain(article);
      expect(each).not.toContain(missing);
      expect(each).not.toContain("Second title");
      expect(each.match(/\[unavailable\]/g)).toHaveLength(2);
    }

    // Published again: a new address, and the old one appears nowhere.
    const oldPath = articlePath;
    articlePath = await publish(article, "Third title", "The article, back.");
    expect(articlePath).not.toBe(oldPath);
    shown = await page(indexPath);
    expect(shown.html).toContain(`href="${articlePath}">Third title</a>`);
    expect(shown.text).toContain(`Third title (${articlePath})`);
    for (const each of [shown.html, shown.text]) expect(each).not.toContain(oldPath);
  });

  it("links a Doc the reader cannot see for visitors, but not in that reader's preview", async () => {
    const hidden = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [workspace.ownerId]));
    const secret = await doc(`#${hidden.name}`);
    const secretPath = await publish(secret, "Secret article", "Behind a private channel.");
    const index = await doc(`#${workspace.channelName}`);
    const indexPath = await publish(index, "Contents", `See ${secret}.`);

    // Visitors: every live public page is public.
    expect((await page(indexPath)).html).toContain(`href="${secretPath}">Secret article</a>`);

    // The owner, who sees it, reviews what visitors get, and which reference became what.
    const owners = (await api.docPublication(ownerWeb, index)).body;
    expect(owners.draft?.doc_refs).toEqual([{ ref: secret, line: 1, title: "Secret article" }]);
    expect(owners.published?.doc_refs).toEqual([{ ref: secret, line: 1, title: "Secret article" }]);
    expect(owners.draft?.preview_html).toContain(`href="${secretPath}"`);

    // An agent that sees the contents but not the article learns nothing of it.
    const agents = (await api.docPublication(workspace.agent, index)).body;
    expect(agents.draft?.doc_refs).toEqual([{ ref: secret, line: 1, title: null }]);
    for (const html of [agents.draft?.preview_html, agents.published?.preview_html]) {
      expect(html).toContain("[unavailable]");
      expect(html).not.toContain(secretPath);
      expect(html).not.toContain("Secret article");
    }
  });

  it("tells whoever publishes a Doc which live pages already name it: contents first, then the article alone", async () => {
    const article = await doc();
    const contents = await doc();
    const draftOnly = await doc();
    const contentsPath = await publish(contents, "Contents", `Read ${article} next.`);
    // A draft that names the article is not a live page.
    expect((await api.saveDocPublicationDraft(workspace.owner, draftOnly, { title: "Draft", content: `${article}`, expected_revision: 0 })).status).toBe(200);

    const before = (await api.docPublication(ownerWeb, article)).body;
    expect(before.linked_from).toEqual([{ ref: contents, title: "Contents" }]);
    expect(JSON.stringify(before.linked_from)).not.toContain("/p/");
    expect((await page(contentsPath)).html).toContain("[unavailable]");

    const articlePath = await publish(article, "The article", "Body.");
    expect((await page(contentsPath)).html).toContain(`href="${articlePath}">The article</a>`);

    // Revoking the contents takes it off the list; publishing it again puts it back, with its new title.
    expect((await api.revokeDocPublicLink(ownerWeb, contents)).status).toBe(200);
    expect((await api.docPublication(ownerWeb, article)).body.linked_from).toEqual([]);
    await publish(contents, "Contents, again", `Read ${article} next.`);
    expect((await api.docPublication(ownerWeb, article)).body.linked_from).toEqual([{ ref: contents, title: "Contents, again" }]);

    // An edition that no longer names it is the one that counts, not an older one.
    await publish(contents, "Contents, later", "Nothing to read.");
    expect((await api.docPublication(ownerWeb, article)).body.linked_from).toEqual([]);
  });

  it("lists only the linking pages the reader can see, and says nothing of the others", async () => {
    const article = await doc(`#${workspace.channelName}`);
    const hidden = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [workspace.ownerId]));
    const secretContents = await doc(`#${hidden.name}`);
    await publish(secretContents, "Secret contents", `See ${article}.`);
    const escaped = await doc(`#${workspace.channelName}`);
    await publish(escaped, "Escaped contents", article.replace("-", "\\-"));

    expect((await api.docPublication(ownerWeb, article)).body.linked_from).toEqual([
      { ref: secretContents, title: "Secret contents" },
      { ref: escaped, title: "Escaped contents" },
    ]);
    expect((await api.docPublication(workspace.agent, article)).body.linked_from).toEqual([{ ref: escaped, title: "Escaped contents" }]);
  });

  it("raises no preflight finding for a Doc reference", async () => {
    const index = await doc();
    const saved = await api.saveDocPublicationDraft(workspace.owner, index, { title: "Contents", content: "- D-1\n- D-2\n- D-987654", expected_revision: 0 });
    expect(saved.body.draft?.preflight.findings).toEqual([]);
    expect(saved.body.draft?.doc_refs.map((each) => each.ref)).toEqual(["D-1", "D-2", "D-987654"]);
  });
});
