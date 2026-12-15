/**
 * Publishing Docs' public previews on the owner's approval of an agent's request (docs/DESIGN.md §4.5 item 6, §4.6
 * item 2; T-667): `waiting_action` of kind `publish_docs`, asked with `pier doc publish D-1 D-2 --task T-n`.
 *
 * Asking: only the agent that has the Task, from the Task's own Run, for at most `MAX_PUBLISH_DOCS` Docs it sees
 * that each have a saved draft. The Docs are locked in ascending id order, as approving locks them, and each draft is
 * run through preflight as the asker sees it: a blocking finding refuses the request, naming every such Doc and rule. The
 * request holds each Doc's id, `draft_revision`, `content_sha256` and `approval_nonce` then. It holds no warnings: the
 * private-conversation checks depend on who looks, so the owner confirms the warnings they see when approving.
 *
 * Seeing it: the note, the workroom's record and the source post give only how many Docs and what happens to them in
 * general, never a Doc's title, number or warnings, so a Doc in a private channel stays out of a public Task. The owner
 * reads the list from `GET /api/tasks/:ref/waiting-action` (only the Docs they see, each with its draft's public title
 * and whether that draft is still the one asked about: a light read the page repeats when Docs change), and the Task's page shows each
 * draft's full public text and warnings from `GET /api/docs/:ref/publication`, marking one whose revision, hash or
 * confirmation code no longer matches the request.
 *
 * Approving: only in a signed-in web-app session of the owner, sending `waiting_event_id` and, for every Doc of the
 * request and no other, the `warnings_sha256` seen on the page (null when none). Anything else is refused before the
 * decision is recorded, and the Task still waits. Board cards and source posts therefore offer no approve button for
 * it, only a way to the Task. Declining needs none of this.
 *
 * Doing it, in the decision's savepoint: the asker must still have the Task; the Docs are locked by id in ascending
 * order as the approver sees them, then their conversations and the workroom in one ascending lock (DESIGN §6 item 2),
 * and each draft is published by `publishReviewedDraft` with the values held and the warnings confirmed. Each Doc gets
 * its own audit event naming the Task. If any Doc's draft was saved again, published, its link revoked (each changes
 * the confirmation code), it is blocked now, or its warnings differ from those confirmed, nothing is published: the
 * savepoint rolls back every earlier Doc's publication, link and event. The Docs after the first that fails are then
 * only checked, and the workroom says the position of each that fails; what blocked each is kept for the agent that
 * asked, as when the owner declines (docs/publishBlocks.ts). Revoking a link stays the owner's one click on the Doc's page; it is not a request.
 */

import { and, eq, inArray, isNull } from "drizzle-orm";

import {
  MAX_PUBLISH_DOCS,
  taskRef,
  type ConversationKind,
  type MessageDto,
  type PublishAck,
  type PublishDocHeldDto,
  type TaskWaitingActionRequest,
} from "@pier/shared/protocol";

import { isOwnerWebSession } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import type { DbPool, DbTx } from "../db/client.ts";
import { lockConversationsInOrder } from "../db/locks.ts";
import { docPublicationDrafts, docPublicLinks, docs as docsTable } from "../db/schema.ts";
import {
  DocNotFoundError,
  ForbiddenError,
  InvalidRequestError,
  PublicationBlockedError,
  PublicationDraftChangedError,
  PublicationWarningsUnconfirmedError,
  TaskConflictError,
} from "../errors.ts";
import { lockDoc, type LockedDoc } from "./docLock.ts";
import { findDocs, getDoc } from "./docView.ts";
import type { PublicPreviewOptions } from "./publicPreview.ts";
import { blockingFindings, checkHeldDoc, describeFailedDocs, storedBlocks, type FailedDoc } from "./publishBlocks.ts";
import { applyAuthorPrivateExcerptBlock, publishReviewedDraft } from "./publishDraft.ts";
import { runPublicationPreflight } from "./publicPreflight.ts";

/** A Doc as the request holds it, fixed when asked. */
export interface HeldDoc {
  readonly id: string;
  readonly ref: string;
  readonly revision: number;
  readonly contentSha256: string;
  readonly approvalNonce: string;
  readonly newLink: boolean;
}

/** What a `publish_docs` request holds: who asked, in which Task, and the Docs in the order asked. */
export interface HeldPublishDocs {
  readonly kind: "publish_docs";
  readonly agent: { readonly id: string; readonly handle: string };
  readonly task: { readonly id: string; readonly ref: string };
  readonly docs: readonly HeldDoc[];
}

/** Where it is asked from: the Task, and the Task of the Run that asks. */
export interface PublishAskContext {
  readonly task: { readonly id: string; readonly number: number; readonly assigneeId: string | null };
  readonly runTaskId: string | null | undefined;
  readonly preview?: PublicPreviewOptions | undefined;
}

type PublishDocsRequest = Extract<TaskWaitingActionRequest, { kind: "publish_docs" }>;

const docs = (count: number): string => `${count} Doc${count === 1 ? "" : "s"}`;
const byId = <T extends { readonly id: string }>(items: readonly T[]): T[] => items.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Checks the request and fixes each Doc's draft as it is now. */
export async function holdPublishDocs(tx: DbTx, actor: Actor, asked: PublishDocsRequest, context: PublishAskContext): Promise<HeldPublishDocs> {
  const ref = taskRef(context.task.number);
  if (actor.kind !== "agent" || actor.run === undefined || context.runTaskId !== context.task.id || context.task.assigneeId !== actor.id) {
    throw new ForbiddenError(`Only the agent that has ${ref} asks for this, from ${ref}'s own session.`);
  }
  if (asked.docs.length > MAX_PUBLISH_DOCS) throw new InvalidRequestError(`Ask for at most ${MAX_PUBLISH_DOCS} Docs at once.`);
  const seen: { readonly id: string; readonly ref: string; readonly homeKind: ConversationKind | null }[] = [];
  for (const reference of asked.docs) {
    const doc = await getDoc(tx, actor.id, reference).catch((error: unknown) => {
      if (error instanceof DocNotFoundError) throw new InvalidRequestError(`There is no Doc ${reference} that you can see.`);
      throw error;
    });
    if (seen.some((each) => each.id === doc.id)) throw new InvalidRequestError(`${doc.ref} is named twice.`);
    seen.push({ id: doc.id, ref: doc.ref, homeKind: doc.home?.kind ?? null });
  }
  const held = new Map<string, HeldDoc>();
  const blocked: string[] = [];
  for (const doc of byId(seen)) {
    await lockDoc(tx, actor, doc.id);
    const [draft] = await tx
      .select()
      .from(docPublicationDrafts)
      .where(and(eq(docPublicationDrafts.docId, doc.id), isNull(docPublicationDrafts.discardedAt)));
    if (draft === undefined) throw new InvalidRequestError(`${doc.ref} has no public preview draft: save one first with pier doc preview-draft ${doc.ref}.`);
    const preflight = applyAuthorPrivateExcerptBlock(
      await runPublicationPreflight(tx, {
        actorId: actor.id,
        title: draft.title,
        content: draft.content,
        byline: draft.byline,
        sourceHomeKind: doc.homeKind,
        allowedHosts: context.preview?.allowedHosts,
        budget: context.preview?.preflightBudget,
        coalesce: false,
      }),
      draft.authorPrivateExcerptBlockedBy,
    );
    if (preflight.blocked) {
      const found = blockingFindings(preflight.findings).map((finding) => `${finding.rule}${finding.line === null ? "" : ` (line ${finding.line})`}`);
      blocked.push(`${doc.ref} (${found.join(", ")})`);
      continue;
    }
    const [link] = await tx
      .select({ id: docPublicLinks.id })
      .from(docPublicLinks)
      .where(and(eq(docPublicLinks.docId, doc.id), isNull(docPublicLinks.revokedAt)));
    held.set(doc.id, { id: doc.id, ref: doc.ref, revision: draft.revision, contentSha256: draft.contentSha256, approvalNonce: draft.approvalNonce, newLink: link === undefined });
  }
  if (blocked.length > 0) {
    throw new InvalidRequestError(
      `Preflight blocks ${blocked.length === 1 ? "this draft" : "these drafts"}: ${blocked.join("; ")}. Change each with pier doc preview-draft, which shows the lines, then ask again.`,
    );
  }
  return {
    kind: "publish_docs",
    agent: { id: actor.id, handle: actor.handle },
    task: { id: context.task.id, ref },
    docs: seen.map((doc) => held.get(doc.id)!),
  };
}

/** The note: how many Docs and what approving does, naming none of them (the workroom and source post may be public). */
export function describePublishDocs(held: HeldPublishDocs): string {
  const fresh = held.docs.filter((doc) => doc.newLink).length;
  const updated = held.docs.length - fresh;
  const links = [fresh === 0 ? undefined : `${fresh} get${fresh === 1 ? "s" : ""} a new public link`, updated === 0 ? undefined : `${updated} update${updated === 1 ? "s" : ""} the text at ${updated === 1 ? "its" : "their"} link`];
  return [
    `Publish the public preview drafts of ${docs(held.docs.length)}, each as it is now: ${links.filter((each) => each !== undefined).join("; ")}.`,
    "Approve it on this Task's page in the web app, which shows each one's full public text and preflight warnings: approving confirms those warnings. If one of them is changed, published or revoked before then, none is published.",
  ].join("\n");
}

export const approvePublishDocsText = (held: HeldPublishDocs): string => `Confirm warnings and publish ${docs(held.docs.length)}`;

/**
 * Before an approval of the request is recorded: it is given in the owner's web session, with what they saw of each
 * of its Docs and no other. Refused otherwise, and the Task still waits.
 */
export function refuseUnreviewedApproval(actor: Actor, ref: string, held: HeldPublishDocs, ack: readonly PublishAck[] | undefined): void {
  if (!isOwnerWebSession(actor)) {
    throw new ForbiddenError(`Approve ${ref} on its page in the web app: publishing Docs is approved where their full text and warnings are shown.`);
  }
  const asked = new Set(held.docs.map((doc) => doc.id));
  const seen = new Set((ack ?? []).map((each) => each.doc_id.toLowerCase()));
  if (ack === undefined || seen.size !== ack.length || seen.size !== asked.size || [...asked].some((id) => !seen.has(id))) {
    throw new TaskConflictError(`What you approve of ${ref} does not name each of its Docs once: reload its page and look at them again.`);
  }
}

/**
 * Refused while doing it: the savepoint is rolled back and the reason said. `record` is what the record of the
 * decision keeps of what blocked, for the agent that asked (docs/publishBlocks.ts).
 */
export class PublishNotDone extends Error {
  readonly record: Readonly<Record<string, unknown>> | undefined;

  constructor(message: string, record?: Readonly<Record<string, unknown>>) {
    super(message);
    this.record = record;
  }
}

/**
 * Publishes every Doc held, as held and with the warnings confirmed, or none: what fails is thrown as
 * `PublishNotDone`, which the caller's savepoint rolls back.
 */
export async function publishHeldDocs(
  tx: DbTx,
  held: HeldPublishDocs,
  context: { readonly approvedBy: Actor; readonly ack: readonly PublishAck[]; readonly workroomConversationId: string; readonly preview?: PublicPreviewOptions | undefined },
): Promise<{ readonly said: string; readonly events: readonly MessageDto[] }> {
  const total = held.docs.length;
  const position = (doc: HeldDoc): string => `Doc ${held.docs.indexOf(doc) + 1} of ${total}`;
  const locked = new Map<string, LockedDoc & { readonly homeKind: ConversationKind | null }>();
  for (const doc of byId(held.docs)) {
    try {
      const row = await lockDoc(tx, context.approvedBy, doc.id);
      const view = await getDoc(tx, context.approvedBy.id, doc.id);
      locked.set(doc.id, { ...row, homeKind: view.home?.kind ?? null });
    } catch (error) {
      if (error instanceof DocNotFoundError) throw new PublishNotDone(`${position(doc)} is gone, or not one you can see; none was published.`);
      throw error;
    }
  }
  await lockConversationsInOrder(tx, [...[...locked.values()].map((doc) => doc.conversationId), context.workroomConversationId]);
  const events: MessageDto[] = [];
  let fresh = 0;
  const failed: FailedDoc[] = [];
  const failedAs = (doc: HeldDoc, outcome: FailedDoc["outcome"]): void => {
    failed.push({ docId: doc.id, position: held.docs.indexOf(doc) + 1, outcome });
  };
  for (const doc of byId(held.docs)) {
    const seen = context.ack.find((each) => each.doc_id.toLowerCase() === doc.id);
    // Once one has failed, nothing is published: the rest are only checked, so that the record names every one that fails.
    if (failed.length > 0) {
      const outcome = await checkHeldDoc(tx, context.approvedBy, doc, { homeKind: locked.get(doc.id)!.homeKind, acknowledged: seen?.warnings_sha256 ?? null, preview: context.preview });
      if (outcome.kind !== "ok") failedAs(doc, outcome);
      continue;
    }
    try {
      const published = await publishReviewedDraft(
        tx,
        context.approvedBy,
        locked.get(doc.id)!,
        { draftRevision: doc.revision, contentSha256: doc.contentSha256, approvalNonce: doc.approvalNonce, acknowledgedWarningsSha256: seen?.warnings_sha256 ?? null },
        context.preview,
        held.task.ref,
      );
      events.push(published.event);
      if (published.createdNewLink) fresh += 1;
    } catch (error) {
      if (error instanceof PublicationDraftChangedError) failedAs(doc, { kind: "changed" });
      else if (error instanceof PublicationBlockedError) failedAs(doc, { kind: "blocked", revision: doc.revision, findings: blockingFindings(error.details.preflight.findings) });
      else if (error instanceof PublicationWarningsUnconfirmedError) failedAs(doc, { kind: "warnings" });
      else if (error instanceof InvalidRequestError) failedAs(doc, { kind: "no_draft" });
      else throw error;
    }
  }
  if (failed.length > 0) {
    const said = describeFailedDocs(failed, total, held.task.ref, "; none was published. Ask again");
    throw new PublishNotDone(said, storedBlocks(held.agent.id, failed));
  }
  const updated = total - fresh;
  return {
    said: `published ${docs(total)}${fresh === 0 ? "" : `, ${fresh} with a new link`}${updated === 0 ? "" : `, ${updated} updating ${updated === 1 ? "its" : "their"} link`}.`,
    events,
  };
}

/** The owner's view of the Docs a request holds: those they see, in the order asked, and how many they do not. */
export async function reviewHeldDocs(db: DbPool, actor: Actor, held: HeldPublishDocs): Promise<{ readonly docs: readonly PublishDocHeldDto[]; readonly unseen: number }> {
  const ids = held.docs.map((doc) => doc.id);
  const visible = new Map((await findDocs(db, actor.id, inArray(docsTable.id, ids), ids.length)).map((doc) => [doc.id, doc]));
  // Each one's draft now, read at once: its public title, and whether it is still the one asked about.
  const drafts = new Map(
    visible.size === 0
      ? []
      : (
          await db
            .select({
              docId: docPublicationDrafts.docId,
              title: docPublicationDrafts.title,
              revision: docPublicationDrafts.revision,
              contentSha256: docPublicationDrafts.contentSha256,
              approvalNonce: docPublicationDrafts.approvalNonce,
            })
            .from(docPublicationDrafts)
            .where(and(inArray(docPublicationDrafts.docId, [...visible.keys()]), isNull(docPublicationDrafts.discardedAt)))
        ).map((row) => [row.docId, row]),
  );
  const shown: PublishDocHeldDto[] = [];
  for (const doc of held.docs) {
    const view = visible.get(doc.id);
    if (view === undefined) continue;
    const draft = drafts.get(doc.id);
    shown.push({
      doc_id: doc.id,
      ref: view.ref,
      draft_revision: doc.revision,
      content_sha256: doc.contentSha256,
      approval_nonce: doc.approvalNonce,
      new_link: doc.newLink,
      title: draft?.title ?? view.title,
      changed: draft === undefined || draft.revision !== doc.revision || draft.contentSha256 !== doc.contentSha256 || draft.approvalNonce !== doc.approvalNonce,
    });
  }
  return { docs: shown, unseen: held.docs.length - shown.length };
}
