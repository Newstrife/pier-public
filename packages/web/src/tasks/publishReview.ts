/**
 * Reviewing an agent's request to publish Docs before approving it (`waiting_action` of kind `publish_docs`; server:
 * packages/server/src/docs/publishRequest.ts). The Task's page lists the Docs the request holds, reads each one's
 * public preview state, and approves only once every Doc's draft is still the one asked about and none is blocked,
 * sending what was seen of each: its warnings' hash. Board cards and source posts offer no approval for it.
 */

import type { DocPublicationStateResponse, PublicationPreflightFindingDto, PublishAck, PublishDocHeldDto, TaskDto, TaskWaitingActionReviewResponse } from "@pier/shared/protocol";

/** Whether approving what the Task waits for needs the review on its own page: no one-tap approval elsewhere. */
export const reviewedOnTaskPage = (task: Pick<TaskDto, "status" | "waiting_action">): boolean =>
  task.status === "waiting" && task.waiting_action?.kind === "publish_docs";

/** What a Doc of the request comes to now. */
export type PublishDocCheck =
  | { readonly kind: "loading" }
  /** Its draft was saved again, published, discarded or its link revoked since it was asked. */
  | { readonly kind: "changed" }
  | { readonly kind: "blocked" }
  | { readonly kind: "ready"; readonly warnings: readonly PublicationPreflightFindingDto[]; readonly warningsSha256: string | null };

export function checkPublishDoc(held: PublishDocHeldDto, state: DocPublicationStateResponse | undefined): PublishDocCheck {
  if (state === undefined) return { kind: "loading" };
  const draft = state.draft;
  if (
    draft === null ||
    draft.revision !== held.draft_revision ||
    draft.content_sha256 !== held.content_sha256 ||
    draft.approval_nonce !== held.approval_nonce
  ) {
    return { kind: "changed" };
  }
  if (draft.preflight.blocked) return { kind: "blocked" };
  return { kind: "ready", warnings: draft.preflight.findings.filter((finding) => finding.severity === "warn"), warningsSha256: draft.preflight.warnings_sha256 };
}

/**
 * What approving sends: for the request the list was read for, which must still be the one the Task waits for, every
 * Doc ready. Undefined while that is not so, and approving is not offered.
 */
export function publishAck(
  task: Pick<TaskDto, "waiting_event_id">,
  review: TaskWaitingActionReviewResponse | undefined,
  checks: readonly PublishDocCheck[],
): { readonly waitingEventId: string; readonly ack: readonly PublishAck[] } | undefined {
  if (review === undefined || review.kind !== "publish_docs" || review.waiting_event_id !== task.waiting_event_id) return undefined;
  const docs = review.docs ?? [];
  if ((review.unseen_docs ?? 0) > 0 || docs.length === 0 || checks.length !== docs.length) return undefined;
  const ack: PublishAck[] = [];
  for (const [index, doc] of docs.entries()) {
    const check = checks[index];
    if (check?.kind !== "ready") return undefined;
    ack.push({ doc_id: doc.doc_id, warnings_sha256: check.warningsSha256 });
  }
  return { waitingEventId: review.waiting_event_id, ack };
}

/** Preflight's rules in words, for the review and the Doc's own publication panel. */
export const PREFLIGHT_RULE_LABEL: Readonly<Record<PublicationPreflightFindingDto["rule"], string>> = {
  credential: "Credential",
  attachment_link: "Attachment link",
  private_excerpt: "Private excerpt",
  unsafe_url: "Unsafe URL",
  local_path: "Local path",
  email: "Email",
  internal_host: "Internal host",
  private_reference: "Private reference",
  private_source_doc: "Private source",
};
