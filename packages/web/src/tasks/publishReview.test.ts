import { describe, expect, it } from "vitest";

import type { DocPublicationStateResponse, PublishDocHeldDto, TaskWaitingActionReviewResponse } from "@pier/shared/protocol";

import { checkPublishDoc, publishAck, reviewedOnTaskPage } from "./publishReview.ts";

const SHA = "a".repeat(64);
const WARNINGS = "b".repeat(64);
const held = (ref: string): PublishDocHeldDto => ({ doc_id: `id-${ref}`, ref, draft_revision: 2, content_sha256: SHA, approval_nonce: `nonce-${ref}`, new_link: true });

function state(ref: string, change: { revision?: number; nonce?: string; blocked?: boolean; warnings?: boolean } = {}): DocPublicationStateResponse {
  return {
    doc_ref: ref,
    doc_version: 1,
    can_publish: true,
    draft: {
      revision: change.revision ?? 2,
      source_version: 1,
      title: "Title",
      content: "Text",
      byline: null,
      content_sha256: SHA,
      approval_nonce: change.nonce ?? `nonce-${ref}`,
      updated_by: "scout",
      updated_at: "2026-12-14T00:00:00.000Z",
      preflight: {
        blocked: change.blocked ?? false,
        warnings_sha256: change.warnings === true ? WARNINGS : null,
        findings:
          change.warnings === true
            ? [{ severity: "warn", rule: "email", field: "content", line: 1, message: "An email address", excerpt: "a@b.c" }]
            : [],
        degraded_links: [],
        degraded_images: [],
      },
      preview_html: "<html></html>",
    },
    published: null,
    public_link: null,
    latest_publication: null,
  } as DocPublicationStateResponse;
}

const review = (docs: readonly PublishDocHeldDto[], event = "event-1", unseen = 0): TaskWaitingActionReviewResponse => ({
  waiting_event_id: event,
  kind: "publish_docs",
  docs,
  unseen_docs: unseen,
});

describe("reviewing a request to publish Docs", () => {
  it("is approved on the Task's page only", () => {
    expect(reviewedOnTaskPage({ status: "waiting", waiting_action: { kind: "publish_docs" } })).toBe(true);
    expect(reviewedOnTaskPage({ status: "waiting", waiting_action: { kind: "create_agent" } })).toBe(false);
    expect(reviewedOnTaskPage({ status: "in_progress", waiting_action: { kind: "publish_docs" } })).toBe(false);
  });

  it("marks a Doc changed when its revision or confirmation code moved, and blocked when preflight blocks it", () => {
    expect(checkPublishDoc(held("D-1"), undefined).kind).toBe("loading");
    expect(checkPublishDoc(held("D-1"), state("D-1", { revision: 3 })).kind).toBe("changed");
    expect(checkPublishDoc(held("D-1"), state("D-1", { nonce: "revoked-since" })).kind).toBe("changed");
    expect(checkPublishDoc(held("D-1"), state("D-1", { blocked: true })).kind).toBe("blocked");
    expect(checkPublishDoc(held("D-1"), state("D-1", { warnings: true }))).toMatchObject({ kind: "ready", warningsSha256: WARNINGS });
  });

  it("offers approval only for the request asked now, with every Doc ready, sending each one's warnings", () => {
    const docs = [held("D-1"), held("D-2")];
    const ready = [checkPublishDoc(docs[0]!, state("D-1")), checkPublishDoc(docs[1]!, state("D-2", { warnings: true }))];
    expect(publishAck({ waiting_event_id: "event-1" }, review(docs), ready)).toEqual({
      waitingEventId: "event-1",
      ack: [
        { doc_id: "id-D-1", warnings_sha256: null },
        { doc_id: "id-D-2", warnings_sha256: WARNINGS },
      ],
    });
    // A list read for an earlier request, a Doc not ready, or one the owner cannot see: no approval.
    expect(publishAck({ waiting_event_id: "event-2" }, review(docs), ready)).toBeUndefined();
    expect(publishAck({ waiting_event_id: "event-1" }, review(docs), [ready[0]!, { kind: "changed" }])).toBeUndefined();
    expect(publishAck({ waiting_event_id: "event-1" }, review(docs), ready.slice(0, 1))).toBeUndefined();
    expect(publishAck({ waiting_event_id: "event-1" }, review(docs, "event-1", 1), ready)).toBeUndefined();
  });
});
