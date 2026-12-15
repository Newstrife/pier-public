/**
 * What preflight blocked when the owner decided on a request to publish Docs (`publish_docs`, docs/publishRequest.ts),
 * for the agent that asked (T-684). Preflight's private-conversation checks depend on who looks, and the owner sees
 * more private conversations than the agent: a draft the agent's preflight passes can be blocked on the owner's page.
 *
 * When the owner declines the request, or approves it and publishing is refused, every Doc of the request is checked
 * as the owner sees it, not only up to the first that fails: its draft must still be the revision, hash (computed
 * again from the text) and confirmation code asked about, else it is only reported as changed; otherwise preflight
 * runs, and when approving, the warnings must be those confirmed.
 *
 * The workroom's record of the decision names the Docs only by their place in the request ("Doc 4 and Doc 6 of 9"),
 * as the rest of the request does, so a Doc in a private channel stays out of a public Task. What blocked each Doc
 * (rule, field, line, the excerpt of the draft and the rule's message) is kept in that record's metadata as it was
 * then, never run again on reading. Reading the workroom (`pier read T-n`) attaches it as `publish_blocks` for the
 * agent that asked only, and only for the Docs it still sees, with their numbers. Findings quote the agent's own
 * draft (credentials masked) and never say which private conversation matched, or who wrote it (publicPreflight.ts).
 */

import { and, eq, isNull } from "drizzle-orm";

import type { ConversationKind, PublicationPreflightFindingDto, PublishBlockDto } from "@pier/shared/protocol";

import type { Actor } from "../auth/tokens.ts";
import type { DbTx } from "../db/client.ts";
import { docPublicationDrafts } from "../db/schema.ts";
import { DocNotFoundError } from "../errors.ts";
import { getDoc } from "./docView.ts";
import type { PublicPreviewOptions } from "./publicPreview.ts";
import { applyAuthorPrivateExcerptBlock, canonicalPublicationSha256 } from "./publishDraft.ts";
import { runPublicationPreflight } from "./publicPreflight.ts";

/** Where the record of a decision keeps what blocked, and for whom. */
export const PUBLISH_BLOCKS_KEY = "publish_blocks";

/** A Doc of a request as the request holds it (docs/publishRequest.ts `HeldDoc`). */
interface AskedDoc {
  readonly id: string;
  readonly revision: number;
  readonly contentSha256: string;
  readonly approvalNonce: string;
}

/** What a Doc of the request comes to as the owner finds it now. */
export type HeldDocOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "changed" | "no_draft" | "gone" | "warnings" }
  | { readonly kind: "blocked"; readonly revision: number; readonly findings: readonly PublicationPreflightFindingDto[] };

/** A Doc that did not pass, by its place in the request (from 1). */
export interface FailedDoc {
  readonly docId: string;
  readonly position: number;
  readonly outcome: Exclude<HeldDocOutcome, { readonly kind: "ok" }>;
}

/** What the record of the decision holds: the agent that asked, and each Doc that preflight blocked. */
interface StoredBlocks {
  readonly asker: string;
  readonly docs: readonly { readonly doc_id: string; readonly position: number; readonly revision: number; readonly findings: readonly PublicationPreflightFindingDto[] }[];
}

/** Only what blocks, as the owner's page shows it. */
export const blockingFindings = (findings: readonly PublicationPreflightFindingDto[]): PublicationPreflightFindingDto[] =>
  findings
    .filter((finding) => finding.severity === "block")
    .map(({ severity, rule, field, line, excerpt, message }) => ({ severity, rule, field, line, excerpt, message }));

/**
 * One Doc of the request, as `owner` finds it now: gone or unseen, its draft changed since asked, blocked by
 * preflight, or (when `acknowledged` is given, as in approving) with other warnings than those confirmed.
 */
export async function checkHeldDoc(
  tx: DbTx,
  owner: Actor,
  doc: AskedDoc,
  options: { readonly homeKind?: ConversationKind | null | undefined; readonly acknowledged?: string | null | undefined; readonly preview?: PublicPreviewOptions | undefined },
): Promise<HeldDocOutcome> {
  let homeKind = options.homeKind;
  if (homeKind === undefined) {
    const view = await getDoc(tx, owner.id, doc.id).catch((error: unknown) => {
      if (error instanceof DocNotFoundError) return undefined;
      throw error;
    });
    if (view === undefined) return { kind: "gone" };
    homeKind = view.home?.kind ?? null;
  }
  const [draft] = await tx
    .select()
    .from(docPublicationDrafts)
    .where(and(eq(docPublicationDrafts.docId, doc.id), isNull(docPublicationDrafts.discardedAt)));
  if (draft === undefined) return { kind: "no_draft" };
  const sha = canonicalPublicationSha256({ title: draft.title, content: draft.content, byline: draft.byline });
  if (draft.revision !== doc.revision || draft.contentSha256 !== doc.contentSha256 || sha !== doc.contentSha256 || draft.approvalNonce !== doc.approvalNonce) {
    return { kind: "changed" };
  }
  const preflight = applyAuthorPrivateExcerptBlock(
    await runPublicationPreflight(tx, {
      actorId: owner.id,
      title: draft.title,
      content: draft.content,
      byline: draft.byline,
      sourceHomeKind: homeKind,
      allowedHosts: options.preview?.allowedHosts,
      budget: options.preview?.preflightBudget,
      coalesce: false,
    }),
    draft.authorPrivateExcerptBlockedBy,
  );
  if (preflight.blocked) return { kind: "blocked", revision: draft.revision, findings: blockingFindings(preflight.findings) };
  if (options.acknowledged !== undefined && preflight.warnings_sha256 !== null && preflight.warnings_sha256 !== options.acknowledged) return { kind: "warnings" };
  return { kind: "ok" };
}

/** Every Doc of a request, in the order asked, checked as the owner who declines it finds it; those that fail. */
export async function checkDeclinedDocs(
  tx: DbTx,
  owner: Actor,
  docs: readonly AskedDoc[],
  preview: PublicPreviewOptions | undefined,
): Promise<FailedDoc[]> {
  const failed: FailedDoc[] = [];
  for (const [index, doc] of docs.entries()) {
    const outcome = await checkHeldDoc(tx, owner, doc, { preview });
    if (outcome.kind !== "ok") failed.push({ docId: doc.id, position: index + 1, outcome });
  }
  return failed;
}

const PHRASES: Readonly<Record<FailedDoc["outcome"]["kind"], readonly [one: string, many: string]>> = {
  gone: ["is gone, or not one you can see", "are gone, or not ones you can see"],
  changed: ["changed since it was asked: its draft was saved again, published, or its link revoked", "changed since they were asked: their drafts were saved again, published, or their links revoked"],
  no_draft: ["has no draft any more", "have no draft any more"],
  blocked: ["is blocked by preflight now", "are blocked by preflight now"],
  warnings: ["has other preflight warnings than those you confirmed", "have other preflight warnings than those you confirmed"],
};

const listed = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;

/**
 * The failed Docs by their place only, grouped by what came of them, as the workroom's record says it: "Doc 4 and
 * Doc 6 of 9 are blocked by preflight now", then `then`, and where the agent that asked reads which lines.
 */
export function describeFailedDocs(failed: readonly FailedDoc[], total: number, taskRef: string, then = ""): string {
  const parts: string[] = [];
  for (const kind of Object.keys(PHRASES) as FailedDoc["outcome"]["kind"][]) {
    const positions = failed.filter((doc) => doc.outcome.kind === kind).map((doc) => doc.position).toSorted((a, b) => a - b);
    if (positions.length === 0) continue;
    const [one, many] = PHRASES[kind];
    parts.push(`${listed(positions.map((position) => `Doc ${position}`))} of ${total} ${positions.length === 1 ? one : many}`);
  }
  const blocked = failed.some((doc) => doc.outcome.kind === "blocked");
  return `${parts.join("; ")}${then}.${blocked ? ` The agent that asked reads what blocks them with pier read ${taskRef}.` : ""}`;
}

/** What the record of the decision keeps, for the agent that asked; undefined when preflight blocked none. */
export function storedBlocks(askerId: string, failed: readonly FailedDoc[]): Readonly<Record<string, unknown>> | undefined {
  const docs = failed.toSorted((a, b) => a.position - b.position).flatMap((doc) =>
    doc.outcome.kind === "blocked" ? [{ doc_id: doc.docId, position: doc.position, revision: doc.outcome.revision, findings: doc.outcome.findings }] : [],
  );
  if (docs.length === 0) return undefined;
  const stored: StoredBlocks = { asker: askerId, docs };
  return { [PUBLISH_BLOCKS_KEY]: stored };
}

function storedOf(metadata: Readonly<Record<string, unknown>>): StoredBlocks | undefined {
  const stored = metadata[PUBLISH_BLOCKS_KEY];
  if (typeof stored !== "object" || stored === null) return undefined;
  const { asker, docs } = stored as Partial<StoredBlocks>;
  return typeof asker === "string" && Array.isArray(docs) ? { asker, docs } : undefined;
}

/**
 * For each message of a page that records what blocked a request, by message id: the blocks, when `reader` is the
 * agent that asked, for the Docs it still sees, with their numbers now.
 */
export async function publishBlocksFor(
  tx: DbTx,
  reader: Actor,
  rows: readonly { readonly id: string; readonly kind: string; readonly metadata: Readonly<Record<string, unknown>> }[],
): Promise<Map<string, PublishBlockDto[]>> {
  const shown = new Map<string, PublishBlockDto[]>();
  for (const row of rows) {
    const stored = row.kind === "event" ? storedOf(row.metadata) : undefined;
    if (stored === undefined || stored.asker !== reader.id) continue;
    const blocks: PublishBlockDto[] = [];
    for (const doc of stored.docs) {
      const view = await getDoc(tx, reader.id, doc.doc_id).catch((error: unknown) => {
        if (error instanceof DocNotFoundError) return undefined;
        throw error;
      });
      if (view !== undefined) blocks.push({ ref: view.ref, position: doc.position, draft_revision: doc.revision, findings: doc.findings });
    }
    if (blocks.length > 0) shown.set(row.id, blocks);
  }
  return shown;
}
