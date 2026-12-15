/**
 * Doc public previews: persisted release drafts, immutable approved
 * publications (shared foundation with D-7 Stage 1), and unauthenticated
 * public preview links (T-68).
 *
 * What is published is a separate text, not the Doc itself: draft for review → approval → link, one table each.
 * - Draft (`doc_publication_drafts`, at most one per Doc): the public title, body and byline, stored apart from the
 *   Doc and not following its new versions. Anyone who can see the Doc may save it (`PUT
 *   /api/docs/:ref/publication/draft`, `pier doc preview-draft`). Each save increments `draft_revision`, recomputes
 *   `content_sha256`, and replaces the one-time confirmation code (`approval_nonce`).
 * - Approval (`doc_publications`): freezes the draft into a row never changed after it is written. It holds only
 *   title, body and byline: no comments, `block_blame`, Home or attachments.
 * - Link (`doc_public_links`, at most one active per Doc): issued on approval when there is none; otherwise the
 *   active one is pointed at the new publication and its address stays the same.
 * Not implemented: links for named people (the reason publications and links are separate tables), access
 * statistics, link expiry, and attachments or images on the public page.
 *
 * Security boundaries:
 * - Publishing and updating: a human owner, only from a web-app login session (`requireOwnerWebSession`); API
 *   tokens and agents cannot. An agent may ask for it in a Task it has, and the owner approves on the Task's page,
 *   in a web-app session, with what was seen of each Doc (`publishRequest.ts`); both go through `publishReviewedDraft`.
 *   Revoking and discarding a draft: a human owner (`requireOwner`).
 * - Approval is bound in one transaction to the exact `draft_revision`, `content_sha256` and `approval_nonce`
 *   reviewed on screen, plus fresh server preflight checks; a draft changed during review fails approval. The
 *   nonce is replaced once used, and on revoke, so a late retry neither publishes twice nor revives a revoked link.
 * - Revocation takes effect at once: `share_token` is cleared and the old address answers 404 from then on. It
 *   runs no preflight, so a preflight error cannot block it.
 * - The address of an active link is returned to everyone who can see the Doc, agents included (T-685), so an agent
 *   can put the links it asked for where they are needed without the owner copying them. The link exists to be read by
 *   strangers, and if it leaks the owner revokes it with one click; revoking ends the address, though it cannot take
 *   the token back out of transcripts it already reached. Unpublished and revoked Docs have no address to return.
 * - Preflight (`publicPreflight.ts`) runs once each on saving the draft, on viewing it, and on approving. The
 *   owner's confirmation of the warnings is bound to `warnings_sha256`, a hash of their set; when it changes they
 *   must be confirmed again. A verbatim private-conversation excerpt is checked against what the saver can see,
 *   and the saver is recorded in `author_private_excerpt_blocked_by`. The block holds even when the approving
 *   owner cannot see that conversation; it is lifted only when that person saves a clean version, or an owner
 *   discards the whole draft.
 * - Publishing, updating and revoking each leave an event in the Doc's conversation, not counted unread and not
 *   breaking freshness, naming the publication and the Doc version it was taken from; never the token, the
 *   address or the public text.
 * - Public GET/HEAD requests at `/p/:token` and `/p/:token.txt` look up only
 *   `doc_public_links` joined to `doc_publications` by SHA-256 token hash, and then, only when the body has Doc
 *   references (`D-n`), map those numbers to Doc ids (`docs.doc_number`, nothing else of the Doc) to read each one's
 *   active link token and the title of the publication it points at (`publicDocRefs.ts`, T-702). They perform
 *   zero writes, read no other workspace table, and never wake agents or create receipts. They are mounted before
 *   the `/api/*` sign-in. `.txt`, or a request preferring `text/plain`, gets the plain-text rendering.
 * - The previews in the app (`preview_html`, `doc_refs`) resolve Doc references the same way, among the Docs the
 *   reader can see, so a reader of the draft learns nothing of a Doc it cannot see.
 * - Any other path or method under `/p` gets the same 404 and never falls through to the web app; an unexpected
 *   error gets a static 500.
 * - Every `/p/*` response (200 and 404, GET and HEAD, HTML and `.txt`) sends
 *   `Cache-Control: no-store`, `CDN-Cache-Control: no-store`, `Referrer-Policy: no-referrer`,
 *   `X-Robots-Tag: noindex`, `X-Content-Type-Options: nosniff`, and a zero-script,
 *   zero-remote-resource CSP.
 */

import { randomUUID } from "node:crypto";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Hono } from "hono";

import {
  docNumberOf,
  publicPreviewPath,
  type DocPublicationDraftDto,
  type DocPublicationDto,
  type DocPublicationStateResponse,
  type DocPublicationSummaryDto,
  type DocPublicLinkDto,
  type MessageDto,
  type PublicDocRefDto,
  type PublishDocBody,
  type SaveDocPublicationDraftBody,
} from "@pier/shared/protocol";

import { isOwnerWebSession, requireOwner, requireOwnerWebSession } from "../auth/permissions.ts";
import { hashToken, type Actor } from "../auth/tokens.ts";
import type { DbPool, DbTx } from "../db/client.ts";
import { actors, docPublicationDrafts, docPublications, docPublicLinks } from "../db/schema.ts";
import {
  InvalidRequestError,
  PublicationDraftChangedError,
} from "../errors.ts";
import { appendMessage } from "../messages/appendMessage.ts";
import { toMessageDto } from "../messages/queries.ts";
import { changedDoc, lockDoc, type ChangedDoc } from "./docLock.ts";
import { livePagesLinkingTo, loadPublicDocLinks, publicDocRefDtos, publicDocRefsOf } from "./publicDocRefs.ts";
import { applyAuthorPrivateExcerptBlock, canonicalPublicationSha256, normalizeByline, publishReviewedDraft } from "./publishDraft.ts";
import { getDoc } from "./docView.ts";
import {
  renderPublicPreviewDocument,
  renderPublicPreviewError,
  renderPublicPreviewErrorText,
  renderPublicPreviewNotFound,
  renderPublicPreviewNotFoundText,
  renderPublicPreviewText,
} from "./publicMarkdown.ts";
import {
  hasPrivateConversationExcerptBlock,
  runPublicationPreflight,
  type PreflightBudget,
} from "./publicPreflight.ts";
import { noteFailure } from "../slowOperations.ts";

/** Strictly validates a public link token before hashing or querying the database. */
const PUBLIC_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export const PUBLIC_PREVIEW_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'none'",
  "connect-src 'none'",
  "img-src 'none'",
  "font-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");

const PUBLIC_PREVIEW_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "cdn-cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "x-content-type-options": "nosniff",
  "content-security-policy": PUBLIC_PREVIEW_CSP,
  vary: "Accept",
};

export const PUBLIC_PREVIEW_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  ...PUBLIC_PREVIEW_SECURITY_HEADERS,
};

export const PUBLIC_PREVIEW_TEXT_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "text/plain; charset=utf-8",
  ...PUBLIC_PREVIEW_SECURITY_HEADERS,
};

/**
 * Allows search crawlers to fetch `/p/` so they can observe `X-Robots-Tag: noindex`,
 * while keeping internal API, auth, git, and WebSocket endpoints disallowed and
 * omitting any sitemap of token URLs.
 */
export const ROBOTS_TXT = [
  "User-agent: *",
  "Allow: /p/",
  "Disallow: /api/",
  "Disallow: /auth/",
  "Disallow: /git/",
  "Disallow: /ws/",
  "",
].join("\n");

export interface PublicPreviewOptions {
  /** Override `PIER_ALLOWED_HOSTS` during preflight (used in tests). */
  readonly allowedHosts?: readonly string[] | undefined;
  /** Override preflight DB scan budget (used in tests). */
  readonly preflightBudget?: Partial<PreflightBudget> | undefined;
  /** Disable in-flight preflight coalescing when called inside a database transaction. */
  readonly coalescePreflight?: boolean | undefined;
}

/** True when `path` belongs to the isolated public preview namespace (`/p` or `/p/...`). */
export { canonicalPublicationSha256 } from "./publishDraft.ts";

export const isPublicPreviewPath = (path: string): boolean => path === "/p" || path.startsWith("/p/");

/**
 * The visitor page of a draft or publication as `actor` previews it now, and what each Doc reference in it becomes:
 * resolved as for a visitor, but among the Docs `actor` can see (`publicDocRefs.ts`).
 */
async function previewWithDocRefs(
  db: DbPool,
  actor: Actor,
  artifact: { readonly title: string; readonly content: string; readonly byline: string | null },
): Promise<{ readonly preview_html: string; readonly doc_refs: PublicDocRefDto[] }> {
  const refs = publicDocRefsOf(artifact.content);
  const links = await loadPublicDocLinks(db, refs, actor.id);
  return {
    preview_html: renderPublicPreviewDocument({ title: artifact.title, content: artifact.content, byline: artifact.byline }, links),
    doc_refs: publicDocRefDtos(refs, links),
  };
}

/** Reads the Doc's draft, preflight, exact visitor HTML preview, and active public link state. */
export async function getDocPublicationState(
  db: DbPool,
  actor: Actor,
  reference: string,
  options: PublicPreviewOptions = {},
): Promise<DocPublicationStateResponse> {
  const doc = await getDoc(db, actor.id, reference);
  const canPublish = isOwnerWebSession(actor);

  const [draftRow] = await db
    .select({
      revision: docPublicationDrafts.revision,
      sourceVersion: docPublicationDrafts.sourceVersion,
      title: docPublicationDrafts.title,
      content: docPublicationDrafts.content,
      byline: docPublicationDrafts.byline,
      contentSha256: docPublicationDrafts.contentSha256,
      approvalNonce: docPublicationDrafts.approvalNonce,
      authorPrivateExcerptBlockedBy: docPublicationDrafts.authorPrivateExcerptBlockedBy,
      updatedAt: docPublicationDrafts.updatedAt,
      updatedBy: actors.handle,
    })
    .from(docPublicationDrafts)
    .innerJoin(actors, eq(actors.id, docPublicationDrafts.updatedBy))
    .where(and(eq(docPublicationDrafts.docId, doc.id), isNull(docPublicationDrafts.discardedAt)))
    .limit(1);

  let draft: DocPublicationDraftDto | null = null;
  if (draftRow !== undefined) {
    const preflight = applyAuthorPrivateExcerptBlock(
      await runPublicationPreflight(db, {
        actorId: actor.id,
        title: draftRow.title,
        content: draftRow.content,
        byline: draftRow.byline,
        sourceHomeKind: doc.home?.kind ?? null,
        allowedHosts: options.allowedHosts,
        budget: options.preflightBudget,
        coalesce: options.coalescePreflight,
      }),
      draftRow.authorPrivateExcerptBlockedBy,
    );
    draft = {
      revision: draftRow.revision,
      source_version: draftRow.sourceVersion,
      title: draftRow.title,
      content: draftRow.content,
      byline: draftRow.byline,
      content_sha256: draftRow.contentSha256,
      approval_nonce: draftRow.approvalNonce,
      updated_by: draftRow.updatedBy,
      updated_at: draftRow.updatedAt.toISOString(),
      preflight,
      ...(await previewWithDocRefs(db, actor, draftRow)),
    };
  }

  const [activeLink] = await db
    .select({
      createdAt: docPublicLinks.createdAt,
      updatedAt: docPublicLinks.updatedAt,
      shareToken: docPublicLinks.shareToken,
      pubId: docPublications.id,
      pubNumber: docPublications.publicationNumber,
      sourceVersion: docPublications.sourceVersion,
      draftRevision: docPublications.draftRevision,
      title: docPublications.title,
      content: docPublications.content,
      byline: docPublications.byline,
      contentSha256: docPublications.contentSha256,
      approvedAt: docPublications.approvedAt,
      approvedBy: actors.handle,
    })
    .from(docPublicLinks)
    .innerJoin(docPublications, eq(docPublications.id, docPublicLinks.publicationId))
    .innerJoin(actors, eq(actors.id, docPublications.approvedBy))
    .where(and(eq(docPublicLinks.docId, doc.id), isNull(docPublicLinks.revokedAt)))
    .limit(1);

  let published: DocPublicationDto | null = null;
  let publicLink: DocPublicLinkDto | null = null;
  if (activeLink !== undefined) {
    published = {
      id: activeLink.pubId,
      publication_number: activeLink.pubNumber,
      source_version: activeLink.sourceVersion,
      draft_revision: activeLink.draftRevision,
      title: activeLink.title,
      content: activeLink.content,
      byline: activeLink.byline,
      content_sha256: activeLink.contentSha256,
      approved_by: activeLink.approvedBy,
      approved_at: activeLink.approvedAt.toISOString(),
      ...(await previewWithDocRefs(db, actor, activeLink)),
    };
    publicLink = {
      created_at: activeLink.createdAt.toISOString(),
      updated_at: activeLink.updatedAt.toISOString(),
      // Everyone who can see the Doc gets the live address (see "Security boundaries" above).
      path: activeLink.shareToken !== null ? publicPreviewPath(activeLink.shareToken) : null,
    };
  }

  const [latestPubRow] = await db
    .select({
      id: docPublications.id,
      publicationNumber: docPublications.publicationNumber,
      sourceVersion: docPublications.sourceVersion,
      title: docPublications.title,
      approvedAt: docPublications.approvedAt,
      approvedBy: actors.handle,
    })
    .from(docPublications)
    .innerJoin(actors, eq(actors.id, docPublications.approvedBy))
    .where(eq(docPublications.docId, doc.id))
    .orderBy(desc(docPublications.publicationNumber))
    .limit(1);

  const latestPublication: DocPublicationSummaryDto | null =
    latestPubRow === undefined
      ? null
      : {
          id: latestPubRow.id,
          publication_number: latestPubRow.publicationNumber,
          source_version: latestPubRow.sourceVersion,
          title: latestPubRow.title,
          approved_by: latestPubRow.approvedBy,
          approved_at: latestPubRow.approvedAt.toISOString(),
        };

  return {
    doc_ref: doc.ref,
    doc_version: doc.version,
    can_publish: canPublish,
    draft,
    published,
    public_link: publicLink,
    latest_publication: latestPublication,
    linked_from: await livePagesLinkingTo(db, { id: doc.id, number: docNumberOf(doc.ref)! }, actor.id),
  };
}

/** Saves (or creates) the Doc's publication draft, bumping `revision` and recalculating `content_sha256`. */
export async function saveDocPublicationDraft(
  tx: DbTx,
  actor: Actor,
  reference: string,
  body: SaveDocPublicationDraftBody,
  options: PublicPreviewOptions = {},
): Promise<DocPublicationStateResponse> {
  const doc = await lockDoc(tx, actor, reference);
  const docDto = await getDoc(tx, actor.id, doc.id);
  const sourceVersion = body.source_version ?? doc.version;
  if (sourceVersion > doc.version) {
    throw new InvalidRequestError(`${doc.ref} has no version ${sourceVersion}; its latest is ${doc.version}.`);
  }

  const [existing] = await tx
    .select({
      revision: docPublicationDrafts.revision,
      contentSha256: docPublicationDrafts.contentSha256,
      approvalNonce: docPublicationDrafts.approvalNonce,
      discardedAt: docPublicationDrafts.discardedAt,
      authorPrivateExcerptBlockedBy: docPublicationDrafts.authorPrivateExcerptBlockedBy,
    })
    .from(docPublicationDrafts)
    .where(eq(docPublicationDrafts.docId, doc.id))
    .for("update");

  const activeExisting = existing !== undefined && existing.discardedAt === null ? existing : undefined;
  const currentActiveRevision = activeExisting?.revision ?? 0;
  if (currentActiveRevision !== body.expected_revision) {
    throw new PublicationDraftChangedError(doc.ref, {
      current_revision: activeExisting?.revision ?? null,
      current_sha256: activeExisting?.contentSha256 ?? null,
      current_approval_nonce: activeExisting?.approvalNonce ?? null,
    });
  }

  const title = body.title.trim();
  const byline = normalizeByline(body.byline);
  const contentSha256 = canonicalPublicationSha256({ title, content: body.content, byline });
  const nextApprovalNonce = randomUUID();

  // Evaluate save-time private-conversation excerpt coverage under the draft author's own visibility.
  // Maintain the set of ALL authors whose saves flagged a private excerpt so neither another collaborator
  // tweaking the draft nor a second author flagging & later clearing only their own excerpt can silently
  // clear an earlier author's outstanding block; only each flagged author saving a clean revision (or
  // discarding the draft) clears their own entry.
  const authorPreflight = await runPublicationPreflight(tx, {
    actorId: actor.id,
    title,
    content: body.content,
    byline,
    sourceHomeKind: docDto.home?.kind ?? null,
    allowedHosts: options.allowedHosts,
    budget: options.preflightBudget,
    coalesce: false,
  });
  const blockedAuthors = new Set<string>(activeExisting?.authorPrivateExcerptBlockedBy ?? []);
  if (hasPrivateConversationExcerptBlock(authorPreflight)) {
    blockedAuthors.add(actor.id);
  } else {
    blockedAuthors.delete(actor.id);
  }
  const nextAuthorBlockedBy = [...blockedAuthors].toSorted();

  if (existing === undefined) {
    await tx.insert(docPublicationDrafts).values({
      docId: doc.id,
      revision: 1,
      sourceVersion,
      title,
      content: body.content,
      byline,
      contentSha256,
      approvalNonce: nextApprovalNonce,
      discardedAt: null,
      authorPrivateExcerptBlockedBy: nextAuthorBlockedBy,
      updatedBy: actor.id,
    });
  } else {
    // Keep `revision` strictly monotonic even across discard + recreate so stale tabs can never overwrite a replacement draft.
    await tx
      .update(docPublicationDrafts)
      .set({
        revision: existing.revision + 1,
        sourceVersion,
        title,
        content: body.content,
        byline,
        contentSha256,
        approvalNonce: nextApprovalNonce,
        discardedAt: null,
        authorPrivateExcerptBlockedBy: nextAuthorBlockedBy,
        updatedBy: actor.id,
        updatedAt: sql`now()`,
      })
      .where(eq(docPublicationDrafts.docId, doc.id));
  }

  return getDocPublicationState(tx, actor, doc.id, { ...options, coalescePreflight: false });
}

export interface DiscardDocPublicationDraftResult {
  readonly docId: string;
  readonly doc: ChangedDoc;
}

/**
 * Discards the Doc's active publication draft without changing any active public link.
 * Clears draft text/title/byline while preserving the row's monotonic `revision` tombstone
 * so recreating a draft never reuses an earlier revision number. Owner only.
 */
export async function discardDocPublicationDraft(
  tx: DbTx,
  actor: Actor,
  reference: string,
): Promise<DiscardDocPublicationDraftResult> {
  requireOwner(actor);
  const doc = await lockDoc(tx, actor, reference);
  const emptySha = canonicalPublicationSha256({ title: "", content: "", byline: null });
  await tx
    .update(docPublicationDrafts)
    .set({
      title: "",
      content: "",
      byline: null,
      contentSha256: emptySha,
      approvalNonce: randomUUID(),
      discardedAt: sql`now()`,
      authorPrivateExcerptBlockedBy: [],
      updatedBy: actor.id,
      updatedAt: sql`now()`,
    })
    .where(and(eq(docPublicationDrafts.docId, doc.id), isNull(docPublicationDrafts.discardedAt)));
  return { docId: doc.id, doc: changedDoc(doc) };
}

export interface PublishDocResult {
  readonly doc: ChangedDoc;
  readonly state: DocPublicationStateResponse;
  readonly createdNewLink: boolean;
  readonly event: MessageDto;
}

/**
 * Approves the exact reviewed draft in one transaction: verifies owner + source
 * Doc visibility, then publishes it as `publishReviewedDraft` does.
 */
export async function publishDocPreview(
  tx: DbTx,
  actor: Actor,
  reference: string,
  body: PublishDocBody,
  options: PublicPreviewOptions = {},
): Promise<PublishDocResult> {
  requireOwnerWebSession(actor);
  const doc = await lockDoc(tx, actor, reference);
  const docDto = await getDoc(tx, actor.id, doc.id);
  const published = await publishReviewedDraft(
    tx,
    actor,
    { ...doc, homeKind: docDto.home?.kind ?? null },
    {
      draftRevision: body.draft_revision,
      contentSha256: body.content_sha256,
      approvalNonce: body.approval_nonce,
      acknowledgedWarningsSha256: body.acknowledged_warnings_sha256,
    },
    options,
  );
  const state = await getDocPublicationState(tx, actor, doc.id, { ...options, coalescePreflight: false });
  return { doc: changedDoc(doc), state, createdNewLink: published.createdNewLink, event: published.event };
}

export interface RevokeDocPublicLinkResult {
  readonly docId: string;
  readonly doc: ChangedDoc;
  readonly revoked: boolean;
  readonly event: MessageDto | undefined;
}

/**
 * Revokes the Doc's active public link immediately. Clears `share_token`, sets
 * `revoked_at`, rotates any active draft's `approval_nonce`, and records the audit
 * event—without running draft preflight or panel reads inside the transaction, so
 * a preflight/read error can never roll back a revocation. Owner only.
 */
export async function revokeDocPublicLink(
  tx: DbTx,
  actor: Actor,
  reference: string,
): Promise<RevokeDocPublicLinkResult> {
  requireOwner(actor);
  const doc = await lockDoc(tx, actor, reference);

  const revokedRows = await tx
    .update(docPublicLinks)
    .set({
      revokedAt: sql`now()`,
      revokedBy: actor.id,
      shareToken: null,
      updatedAt: sql`now()`,
    })
    .where(and(eq(docPublicLinks.docId, doc.id), isNull(docPublicLinks.revokedAt)))
    .returning({ id: docPublicLinks.id });

  // Rotate any active draft's approval nonce on revoke as well, invalidating any in-flight confirmation from before revocation.
  await tx
    .update(docPublicationDrafts)
    .set({ approvalNonce: randomUUID() })
    .where(and(eq(docPublicationDrafts.docId, doc.id), isNull(docPublicationDrafts.discardedAt)));

  const revoked = revokedRows.length > 0;
  let event: MessageDto | undefined;
  if (revoked) {
    const written = await appendMessage(tx, {
      conversationId: doc.conversationId,
      senderId: actor.id,
      kind: "event",
      content: `Revoked public preview of ${doc.ref}`,
      wakeDepth: doc.wakeDepth,
      countsUnread: false,
      breaksFreshness: false,
    });
    event = toMessageDto({ ...written, senderHandle: actor.handle });
  }

  return { docId: doc.id, doc: changedDoc(doc), revoked, event };
}

/**
 * Reads the currently approved public artifact for a visitor's token.
 * Touches ONLY `doc_public_links` and `doc_publications` (its Doc references are read apart, `publicDocRefs.ts`), performs zero writes,
 * and returns only `{ title, content, byline }`.
 */
export async function loadActivePublicPreview(
  db: DbPool,
  rawToken: string,
): Promise<{ readonly title: string; readonly content: string; readonly byline: string | null } | undefined> {
  if (!PUBLIC_TOKEN_PATTERN.test(rawToken)) return undefined;
  const [row] = await db
    .select({
      title: docPublications.title,
      content: docPublications.content,
      byline: docPublications.byline,
    })
    .from(docPublicLinks)
    .innerJoin(docPublications, eq(docPublications.id, docPublicLinks.publicationId))
    .where(and(eq(docPublicLinks.tokenHash, hashToken(rawToken)), isNull(docPublicLinks.revokedAt)))
    .limit(1);
  return row;
}

const Q_VALUE_PATTERN = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

// True when an HTTP `Accept` header explicitly names `text/plain` with a positive
// weight strictly preferred over `text/html` (per RFC 9110 §12.5.1).
// Default `*/*`, `text/*`, browser `text/html`, and equal-weight ties keep returning HTML.
export function prefersPlainTextAccept(acceptHeader: string | undefined): boolean {
  if (acceptHeader === undefined || acceptHeader.trim() === "") return false;
  const bounded = acceptHeader.length > 1024 ? acceptHeader.slice(0, 1024) : acceptHeader;
  const clauses = bounded.split(",");
  const limit = Math.min(clauses.length, 32);

  let bestPlainSpec = 0;
  let bestPlainQ = 0;
  let bestHtmlSpec = 0;
  let bestHtmlQ = 0;

  for (let i = 0; i < limit; i += 1) {
    const rawClause = (clauses[i] ?? "").trim();
    if (rawClause === "") continue;
    const parts = rawClause.split(";");
    const mediaRange = (parts[0] ?? "").trim().toLowerCase();
    if (
      mediaRange !== "text/plain" &&
      mediaRange !== "text/html" &&
      mediaRange !== "text/*" &&
      mediaRange !== "*/*"
    ) {
      continue;
    }

    let q = 1;
    let invalidQ = false;
    for (let p = 1; p < parts.length; p += 1) {
      const param = parts[p] ?? "";
      const eqAt = param.indexOf("=");
      if (eqAt === -1) continue;
      const key = param.slice(0, eqAt).trim().toLowerCase();
      if (key !== "q") continue;
      const val = param.slice(eqAt + 1).trim();
      if (!Q_VALUE_PATTERN.test(val)) {
        invalidQ = true;
      } else {
        q = Number(val);
      }
      break;
    }
    if (invalidQ) continue;

    if (mediaRange === "text/plain" || mediaRange === "text/*" || mediaRange === "*/*") {
      const spec = mediaRange === "text/plain" ? 3 : mediaRange === "text/*" ? 2 : 1;
      if (spec > bestPlainSpec || (spec === bestPlainSpec && q > bestPlainQ)) {
        bestPlainSpec = spec;
        bestPlainQ = q;
      }
    }

    if (mediaRange === "text/html" || mediaRange === "text/*" || mediaRange === "*/*") {
      const spec = mediaRange === "text/html" ? 3 : mediaRange === "text/*" ? 2 : 1;
      if (spec > bestHtmlSpec || (spec === bestHtmlSpec && q > bestHtmlQ)) {
        bestHtmlSpec = spec;
        bestHtmlQ = q;
      }
    }
  }

  return (
    bestPlainSpec === 3 &&
    bestPlainQ > 0 &&
    (bestPlainQ > bestHtmlQ || (bestPlainQ === bestHtmlQ && bestPlainSpec > bestHtmlSpec))
  );
}

function respondPublicHtml(method: string, status: 200 | 404 | 500, html: string): Response {
  return new Response(method === "HEAD" ? null : html, { status, headers: PUBLIC_PREVIEW_HEADERS });
}

function respondPublicText(method: string, status: 200 | 404 | 500, text: string): Response {
  return new Response(method === "HEAD" ? null : text, { status, headers: PUBLIC_PREVIEW_TEXT_HEADERS });
}

/**
 * Mounts the unauthenticated read-only visitor routes (`/p/:token`, `/p/:token.txt`, and `/robots.txt`).
 * Must be registered before `/api/*` auth middleware and before `serveWebPage`.
 */
export function servePublicPreviews<E extends object>(app: Hono<E>, { db }: { readonly db: DbPool }): void {
  const notFoundHtml = renderPublicPreviewNotFound();
  const notFoundText = renderPublicPreviewNotFoundText();

  app.get("/robots.txt", (c) =>
    new Response(c.req.method === "HEAD" ? null : ROBOTS_TXT, {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff",
      },
    }),
  );

  app.get("/p/:token", async (c) => {
    const param = c.req.param("token");
    const hasTxtSuffix = param.endsWith(".txt");
    const rawToken = hasTxtSuffix ? param.slice(0, -4) : param;
    const wantsText = hasTxtSuffix || prefersPlainTextAccept(c.req.header("accept"));
    try {
      const artifact = await loadActivePublicPreview(db, rawToken);
      if (artifact === undefined) {
        return wantsText
          ? respondPublicText(c.req.method, 404, notFoundText)
          : respondPublicHtml(c.req.method, 404, notFoundHtml);
      }
      // Doc references link to the referenced Docs' live public pages as of this request (`publicDocRefs.ts`).
      const links = await loadPublicDocLinks(db, publicDocRefsOf(artifact.content));
      return wantsText
        ? respondPublicText(c.req.method, 200, renderPublicPreviewText(artifact, links))
        : respondPublicHtml(c.req.method, 200, renderPublicPreviewDocument(artifact, links));
    } catch (error) {
      // The request's one log line keeps only allowlisted fields of the error (slowOperations.ts).
      noteFailure(error);
      return publicPreviewErrorResponse(c.req.method, wantsText);
    }
  });

  // Any other path or method under `/p` gets the identical uniform no-store, noindex 404
  // and never falls through to the workspace SPA.
  const respondNotFound = (method: string, path: string, accept: string | undefined): Response =>
    path.endsWith(".txt") || prefersPlainTextAccept(accept)
      ? respondPublicText(method, 404, notFoundText)
      : respondPublicHtml(method, 404, notFoundHtml);
  app.all("/p", (c) => respondNotFound(c.req.method, c.req.path, c.req.header("accept")));
  app.all("/p/*", (c) => respondNotFound(c.req.method, c.req.path, c.req.header("accept")));
}

/** Safe static 500 response for unexpected failures on `/p/*`. */
export function publicPreviewErrorResponse(method: string, wantsText = false): Response {
  return wantsText
    ? respondPublicText(method, 500, renderPublicPreviewErrorText())
    : respondPublicHtml(method, 500, renderPublicPreviewError());
}
