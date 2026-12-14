/**
 * Publishing a reviewed draft of a Doc's public preview (docs/DESIGN.md §4.6): what the publish button on the Doc's
 * panel (`publishDocPreview`) and an approved request to publish Docs (`publishRequest.ts`) both do once the caller
 * has checked who approves, and the checks both run. The rest of the preview workflow is in `publicPreview.ts`.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, eq, isNull, sql } from "drizzle-orm";

import type { ConversationKind, MessageDto, PublicationPreflightDto } from "@pier/shared/protocol";

import { hashToken, type Actor } from "../auth/tokens.ts";
import type { DbTx } from "../db/client.ts";
import { docPublicationDrafts, docPublications, docPublicLinks } from "../db/schema.ts";
import { InvalidRequestError, PublicationBlockedError, PublicationDraftChangedError, PublicationWarningsUnconfirmedError } from "../errors.ts";
import { appendMessage } from "../messages/appendMessage.ts";
import { toMessageDto } from "../messages/queries.ts";
import type { LockedDoc } from "./docLock.ts";
import { hasPrivateConversationExcerptBlock, runPublicationPreflight } from "./publicPreflight.ts";
import type { PublicPreviewOptions } from "./publicPreview.ts";

export function normalizeByline(byline: string | null | undefined): string | null {
  if (byline === undefined || byline === null) return null;
  const trimmed = byline.trim();
  return trimmed === "" ? null : trimmed;
}

/** Canonical SHA-256 hex digest binding approval to the exact title, content, and byline. */
export function canonicalPublicationSha256(artifact: {
  readonly title: string;
  readonly content: string;
  readonly byline: string | null;
}): string {
  const payload = JSON.stringify({
    title: artifact.title,
    content: artifact.content,
    byline: normalizeByline(artifact.byline),
  });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Preserves a save-time private-conversation excerpt block recorded under the draft author's
 * visibility when viewed or approved by an actor (such as an owner) who cannot see that
 * private conversation—without revealing the conversation, line number, or matched text.
 */
export function applyAuthorPrivateExcerptBlock(
  preflight: PublicationPreflightDto,
  authorPrivateExcerptBlockedBy: readonly string[],
): PublicationPreflightDto {
  if (authorPrivateExcerptBlockedBy.length === 0 || hasPrivateConversationExcerptBlock(preflight)) {
    return preflight;
  }
  return {
    ...preflight,
    blocked: true,
    findings: [
      {
        severity: "block",
        rule: "private_excerpt",
        field: "source",
        line: null,
        excerpt: "Draft author's private conversation excerpt",
        message:
          "The draft author's save-time preflight detected a verbatim excerpt from a private conversation. Have the draft author remove it, or discard the draft and start fresh.",
      },
      ...preflight.findings,
    ],
  };
}

/** The draft as the owner reviewed it, and the warnings they confirmed: what a publication must still match. */
export interface ReviewedDraft {
  readonly draftRevision: number;
  readonly contentSha256: string;
  readonly approvalNonce: string;
  readonly acknowledgedWarningsSha256: string | null | undefined;
}

/**
 * Publishes a Doc's draft, the Doc locked (`lockDoc`) and its conversation too, by whoever may approve it (the
 * caller checks that): the publish button, and an approved `publish_docs` request (docs/publishRequest.ts). Confirms
 * `draft_revision`, `content_sha256` and `approval_nonce` match the locked draft, enforces server preflight as the
 * approver and the warnings confirmed, freezes a new immutable `doc_publications` row, issues (or updates) the Doc's
 * single active public link, consumes the nonce and leaves the audit event; `askedIn` names the Task a request came from.
 */
export async function publishReviewedDraft(
  tx: DbTx,
  actor: Actor,
  doc: Pick<LockedDoc, "id" | "ref" | "conversationId" | "wakeDepth"> & { readonly homeKind: ConversationKind | null },
  reviewed: ReviewedDraft,
  options: PublicPreviewOptions = {},
  askedIn?: string,
): Promise<{ readonly createdNewLink: boolean; readonly event: MessageDto }> {
  const [draft] = await tx
    .select()
    .from(docPublicationDrafts)
    .where(and(eq(docPublicationDrafts.docId, doc.id), isNull(docPublicationDrafts.discardedAt)))
    .for("update");

  if (draft === undefined) {
    throw new InvalidRequestError(`Save a public preview draft for ${doc.ref} before publishing.`);
  }
  const actualSha = canonicalPublicationSha256({ title: draft.title, content: draft.content, byline: draft.byline });
  if (
    draft.revision !== reviewed.draftRevision ||
    draft.contentSha256 !== reviewed.contentSha256 ||
    draft.approvalNonce !== reviewed.approvalNonce ||
    actualSha !== reviewed.contentSha256
  ) {
    throw new PublicationDraftChangedError(doc.ref, {
      current_revision: draft.revision,
      current_sha256: draft.contentSha256,
      current_approval_nonce: draft.approvalNonce,
    });
  }

  const preflight = applyAuthorPrivateExcerptBlock(
    await runPublicationPreflight(tx, {
      actorId: actor.id,
      title: draft.title,
      content: draft.content,
      byline: draft.byline,
      sourceHomeKind: doc.homeKind,
      allowedHosts: options.allowedHosts,
      budget: options.preflightBudget,
      coalesce: false,
    }),
    draft.authorPrivateExcerptBlockedBy,
  );
  if (preflight.blocked) {
    throw new PublicationBlockedError(doc.ref, { preflight });
  }
  if (
    preflight.warnings_sha256 !== null &&
    reviewed.acknowledgedWarningsSha256 !== preflight.warnings_sha256
  ) {
    throw new PublicationWarningsUnconfirmedError(doc.ref, { preflight });
  }

  const [latest] = await tx
    .select({ maxNumber: sql<number>`coalesce(max(${docPublications.publicationNumber}), 0)::int` })
    .from(docPublications)
    .where(eq(docPublications.docId, doc.id));
  const publicationNumber = (latest?.maxNumber ?? 0) + 1;

  const [createdPublication] = await tx
    .insert(docPublications)
    .values({
      docId: doc.id,
      publicationNumber,
      sourceVersion: draft.sourceVersion,
      draftRevision: draft.revision,
      title: draft.title,
      content: draft.content,
      byline: draft.byline,
      contentSha256: actualSha,
      approvedBy: actor.id,
    })
    .returning({ id: docPublications.id });
  if (createdPublication === undefined) throw new Error("INSERT doc_publications produced no row");

  const [activeLink] = await tx
    .select({ id: docPublicLinks.id })
    .from(docPublicLinks)
    .where(and(eq(docPublicLinks.docId, doc.id), isNull(docPublicLinks.revokedAt)))
    .for("update");

  let createdNewLink: boolean;
  if (activeLink !== undefined) {
    await tx
      .update(docPublicLinks)
      .set({ publicationId: createdPublication.id, updatedAt: sql`now()` })
      .where(eq(docPublicLinks.id, activeLink.id));
    createdNewLink = false;
  } else {
    const token = randomBytes(32).toString("base64url");
    await tx.insert(docPublicLinks).values({
      docId: doc.id,
      publicationId: createdPublication.id,
      tokenHash: hashToken(token),
      shareToken: token,
      createdBy: actor.id,
    });
    createdNewLink = true;
  }

  // Consume the one-time approval nonce so a delayed retry cannot re-publish or undo a later revocation.
  await tx
    .update(docPublicationDrafts)
    .set({ approvalNonce: randomUUID() })
    .where(eq(docPublicationDrafts.docId, doc.id));

  // Audit event in the Doc's conversation: never includes the share token, URL, or published text, and wakes nobody.
  const event = await appendMessage(tx, {
    conversationId: doc.conversationId,
    senderId: actor.id,
    kind: "event",
    content:
      (createdNewLink
        ? `Published public preview #${publicationNumber} of ${doc.ref} (from version ${draft.sourceVersion})`
        : `Updated public preview of ${doc.ref} to #${publicationNumber} (from version ${draft.sourceVersion})`) +
      (askedIn === undefined ? "" : `, as asked in ${askedIn}`),
    wakeDepth: doc.wakeDepth,
    countsUnread: false,
    breaksFreshness: false,
  });

  return { createdNewLink, event: toMessageDto({ ...event, senderHandle: actor.handle }) };
}
