/**
 * Doc references on a public page (T-702): a `D-n` in a published body's prose becomes, each time the page is
 * read, a link to that Doc's live public page, or `[unavailable]`.
 *
 * - What counts: a bare `D-n` in prose by the app's own reference grammar (`refsInText`, T-212), outside code,
 *   link text, images and raw HTML (`REF_SKIP_NODE_TYPES`). `D-n:k` names a message, which has no public page: it
 *   stays as written, as do `T-n` and channel references.
 * - What it becomes: when the Doc has an active link (`doc_public_links`, not revoked, with its token), a link to
 *   `/p/<token>` labelled with the title of the publication that link points at, as plain text; otherwise the one
 *   placeholder `UNAVAILABLE_DOC_REF`, the same for a Doc never published, one revoked and one that does not exist,
 *   so a visitor learns neither its number nor whether it exists. A Doc's title is never read for this.
 * - Who resolves: a visitor through `loadPublicDocLinks` with no reader, which reads only `docs.doc_number → id`
 *   and, for that id, the active link's token and its publication's title (one query, no writes). The app's previews
 *   pass the reader, and a Doc the reader cannot see (`visibleTo`) resolves as unavailable, so a preview never tells
 *   a reader of a Doc it cannot see. Nothing is stored: a link follows its target's publishing, updating and revoking.
 * - Bounds: at most `PUBLIC_DOC_REF_LIMIT` distinct numbers are looked up per page; the rest are unavailable.
 * - The other way (`livePagesLinkingTo`): a Doc's review lists the live public pages that refer to it, by the same
 *   rule and bound, among those the reader can see, so whoever publishes it knows where its address will appear.
 */

import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import {
  docRef,
  publicPreviewPath,
  REF_SKIP_NODE_TYPES,
  refsInText,
  type PublicDocRefDto,
  type PublicLinkingPageDto,
} from "@pier/shared/protocol";

import { isRootOfConversation, root, visibleTo } from "../conversations/access.ts";
import type { DbPool, DbTx } from "../db/client.ts";
import { conversations, docPublications, docPublicLinks, docs } from "../db/schema.ts";

/** What a visitor reads in place of a Doc reference that has no live public page. */
export const UNAVAILABLE_DOC_REF = "[unavailable]";

/** At most this many distinct Doc numbers are looked up for one page. */
export const PUBLIC_DOC_REF_LIMIT = 500;

/** The node a resolved reference becomes in the public renderers' Markdown tree (`publicMarkdown.ts`). */
export const PUBLIC_DOC_REF_NODE = "pierDocRef";

export interface PublicDocLink {
  /** The title of the publication the Doc's active link points at. */
  readonly title: string;
  /** `/p/<token>` of that link. */
  readonly path: string;
}

/** The live public pages of the referenced Docs, by Doc number; a number not in it is unavailable. */
export type PublicDocLinks = ReadonlyMap<number, PublicDocLink>;

export const NO_PUBLIC_DOC_LINKS: PublicDocLinks = new Map();

interface RefNode {
  readonly type: string;
  readonly value?: string;
  readonly path?: string;
  readonly children?: readonly RefNode[];
  readonly position?: { readonly start?: { readonly line?: number } };
}

const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * Cheap test that a decoded text node may hold a Doc reference. Only on decoded text: the source can spell one with
 * Markdown escapes or character references (`D\-97`, `D&#45;97`) that the renderer reads as `D-97`.
 */
const MAY_HOLD_DOC_REF = /D-[1-9]/;

function docNumbersIn(value: string): { readonly number: number; readonly text: string; readonly index: number }[] {
  return refsInText(value).flatMap((found) =>
    found.ref.kind === "doc" && found.ref.seq === undefined ? [{ number: found.ref.number, text: found.text, index: found.index }] : [],
  );
}

/**
 * Replaces the Doc references in a parsed tree (the public renderers' own) by `PUBLIC_DOC_REF_NODE` nodes: the
 * linked title, or the placeholder. Returns a new tree; nodes without references are shared, not copied.
 */
export function resolvePublicDocRefs<T extends RefNode>(tree: T, links: PublicDocLinks): T {
  const visit = (node: RefNode): RefNode => {
    if (REF_SKIP_NODE_TYPES.has(node.type)) return node;
    if (node.type === "text" && typeof node.value === "string") {
      const found = MAY_HOLD_DOC_REF.test(node.value) ? docNumbersIn(node.value) : [];
      if (found.length === 0) return node;
      const parts: RefNode[] = [];
      let at = 0;
      for (const each of found) {
        if (each.index > at) parts.push({ type: "text", value: node.value.slice(at, each.index) });
        const link = links.get(each.number);
        parts.push(
          link === undefined
            ? { type: PUBLIC_DOC_REF_NODE, value: UNAVAILABLE_DOC_REF }
            : { type: PUBLIC_DOC_REF_NODE, value: link.title, path: link.path },
        );
        at = each.index + each.text.length;
      }
      if (at < node.value.length) parts.push({ type: "text", value: node.value.slice(at) });
      // A text node stands for its parts: the caller splices them in its place.
      return { type: "pierDocRefParts", children: parts };
    }
    const children = node.children;
    if (children === undefined) return node;
    let changed = false;
    const next: RefNode[] = [];
    for (const child of children) {
      const visited = visit(child);
      if (visited !== child) changed = true;
      if (visited.type === "pierDocRefParts") next.push(...(visited.children ?? []));
      else next.push(visited);
    }
    return changed ? { ...node, children: next } : node;
  };
  const resolved = visit(tree);
  return (resolved.type === "pierDocRefParts" ? { type: "root", children: resolved.children } : resolved) as T;
}

/** A Doc reference of a body: its number and the line it first appears on. */
export interface PublicDocRef {
  readonly number: number;
  readonly line: number | null;
}

/** The Doc references of a Markdown body, in order of first appearance, each with the line it first appears on. */
export function publicDocRefsOf(content: string): readonly PublicDocRef[] {
  const seen = new Map<number, number | null>();
  const visit = (node: RefNode): void => {
    if (REF_SKIP_NODE_TYPES.has(node.type)) return;
    if (node.type === "text" && typeof node.value === "string") {
      if (!MAY_HOLD_DOC_REF.test(node.value)) return;
      const start = node.position?.start?.line;
      for (const each of docNumbersIn(node.value)) {
        if (seen.has(each.number)) continue;
        const before = node.value.slice(0, each.index).match(/\n/g)?.length ?? 0;
        seen.set(each.number, typeof start === "number" ? start + before : null);
      }
      return;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(parser.parse(content) as unknown as RefNode);
  return [...seen].map(([number, line]) => ({ number, line }));
}

/**
 * The live public pages of the Docs a body refers to (`publicDocRefsOf`). Without `readerId` (a visitor), every Doc
 * with an active link; with it (a preview in the app), only those the reader can see.
 */
export async function loadPublicDocLinks(
  db: DbPool | DbTx,
  refs: readonly PublicDocRef[],
  readerId?: string,
): Promise<PublicDocLinks> {
  const numbers = refs.slice(0, PUBLIC_DOC_REF_LIMIT).map((each) => each.number);
  if (numbers.length === 0) return NO_PUBLIC_DOC_LINKS;
  const live = and(
    inArray(docs.docNumber, numbers),
    isNull(docPublicLinks.revokedAt),
    isNotNull(docPublicLinks.shareToken),
  );
  const select = { number: docs.docNumber, title: docPublications.title, token: docPublicLinks.shareToken };
  const rows =
    readerId === undefined
      ? await db
          .select(select)
          .from(docs)
          .innerJoin(docPublicLinks, eq(docPublicLinks.docId, docs.id))
          .innerJoin(docPublications, eq(docPublications.id, docPublicLinks.publicationId))
          .where(live)
      : await db
          .select(select)
          .from(docs)
          .innerJoin(docPublicLinks, eq(docPublicLinks.docId, docs.id))
          .innerJoin(docPublications, eq(docPublications.id, docPublicLinks.publicationId))
          .innerJoin(conversations, eq(conversations.id, docs.conversationId))
          .innerJoin(root, isRootOfConversation)
          .where(and(live, visibleTo(readerId)));
  const links = new Map<number, PublicDocLink>();
  for (const row of rows) {
    if (row.token !== null) links.set(row.number, { title: row.title, path: publicPreviewPath(row.token) });
  }
  return links;
}

/** What each Doc reference of a body becomes, for the signed-in review (`D-97 → title` or `→ [unavailable]`). */
export function publicDocRefDtos(refs: readonly PublicDocRef[], links: PublicDocLinks): PublicDocRefDto[] {
  return refs.map(({ number, line }) => ({
    ref: `D-${number}`,
    line,
    title: links.get(number)?.title ?? null,
  }));
}

/** The Doc numbers each publication refers to, within the bound; publications never change, so their id keys it. */
const linkedNumbersByPublication = new Map<string, ReadonlySet<number>>();
const MAX_CACHED_PUBLICATIONS = 512;

function linkedNumbersOf(publicationId: string, content: string): ReadonlySet<number> {
  const hit = linkedNumbersByPublication.get(publicationId);
  if (hit !== undefined) return hit;
  const numbers = new Set(
    publicDocRefsOf(content)
      .slice(0, PUBLIC_DOC_REF_LIMIT)
      .map((each) => each.number),
  );
  if (linkedNumbersByPublication.size >= MAX_CACHED_PUBLICATIONS) {
    const oldest = linkedNumbersByPublication.keys().next().value;
    if (oldest !== undefined) linkedNumbersByPublication.delete(oldest);
  }
  linkedNumbersByPublication.set(publicationId, numbers);
  return numbers;
}

/**
 * The live public pages, other than the Doc's own, whose publication refers to Doc `docNumber` as a visitor's page
 * resolves it (so they link to it whenever it is published), among those `readerId` can see. Only their references
 * and public titles: never their addresses, nor how many the reader cannot see.
 */
export async function livePagesLinkingTo(
  db: DbPool | DbTx,
  target: { readonly id: string; readonly number: number },
  readerId: string,
): Promise<PublicLinkingPageDto[]> {
  // Any spelling of `D-n` keeps the digits of n in the source unless they are character references (`&#…;`).
  const mayRefer = or(
    sql`strpos(${docPublications.content}, ${String(target.number)}) > 0`,
    sql`strpos(${docPublications.content}, '&') > 0`,
  );
  const candidates = await db
    .select({ publicationId: docPublications.id, number: docs.docNumber, title: docPublications.title })
    .from(docPublicLinks)
    .innerJoin(docPublications, eq(docPublications.id, docPublicLinks.publicationId))
    .innerJoin(docs, eq(docs.id, docPublicLinks.docId))
    .innerJoin(conversations, eq(conversations.id, docs.conversationId))
    .innerJoin(root, isRootOfConversation)
    .where(and(isNull(docPublicLinks.revokedAt), isNotNull(docPublicLinks.shareToken), ne(docs.id, target.id), mayRefer, visibleTo(readerId)))
    .orderBy(asc(docs.docNumber));
  const linked = new Map<string, ReadonlySet<number>>();
  for (const each of candidates) {
    const cached = linkedNumbersByPublication.get(each.publicationId);
    if (cached !== undefined) linked.set(each.publicationId, cached);
  }
  const unread = candidates.filter((each) => !linked.has(each.publicationId)).map((each) => each.publicationId);
  if (unread.length > 0) {
    const bodies = await db
      .select({ id: docPublications.id, content: docPublications.content })
      .from(docPublications)
      .where(inArray(docPublications.id, unread));
    for (const body of bodies) linked.set(body.id, linkedNumbersOf(body.id, body.content));
  }
  return candidates.flatMap((each) =>
    linked.get(each.publicationId)?.has(target.number) === true ? [{ ref: docRef(each.number), title: each.title }] : [],
  );
}
