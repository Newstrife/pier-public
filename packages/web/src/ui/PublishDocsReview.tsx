import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { PublishDocHeldDto, TaskDto, TaskResponse } from "@pier/shared/protocol";

import { hashForDoc } from "../routes.ts";
import { checkPublishDoc, PREFLIGHT_RULE_LABEL, publishAck, type PublishDocCheck } from "../tasks/publishReview.ts";
import { CHIP, LINK, OUTLINE_BUTTON, PRIMARY_BUTTON, QUIET_BUTTON, REF, TONE } from "./bits.tsx";
import { reportFailure } from "./kit.tsx";
import { messageOf, useSession } from "./session.ts";

const STATUS: Record<PublishDocCheck["kind"], { readonly tone: keyof typeof TONE; readonly label: string }> = {
  loading: { tone: "neutral", label: "Loading…" },
  changed: { tone: "rose", label: "Changed since asked" },
  blocked: { tone: "rose", label: "Blocked" },
  ready: { tone: "emerald", label: "Ready" },
};

function statusOf(check: PublishDocCheck): { readonly tone: keyof typeof TONE; readonly label: string } {
  if (check.kind !== "ready" || check.warnings.length === 0) return STATUS[check.kind];
  return { tone: "amber", label: `${check.warnings.length} warning${check.warnings.length === 1 ? "" : "s"}` };
}

function HeldDocRow({ doc, check, title, previewHtml }: { readonly doc: PublishDocHeldDto; readonly check: PublishDocCheck; readonly title: string | undefined; readonly previewHtml: string | undefined }) {
  const [open, setOpen] = useState(false);
  const status = statusOf(check);
  return (
    <li className="rounded-md bg-white/70 px-2.5 py-2 ring-1 ring-ink-200 ring-inset dark:bg-ink-950/40 dark:ring-ink-700/60" data-publish-doc={doc.ref}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {/* The title keeps room; on a narrow screen the chips go under it. */}
        <span className="flex min-w-0 flex-1 basis-56 items-center gap-2">
          <a className={REF} href={hashForDoc(doc.ref)}>
            {doc.ref}
          </a>
          <span className="min-w-0 truncate text-[13px] font-medium">{title ?? ""}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <span className={`${CHIP} ${TONE.neutral}`}>{doc.new_link ? "New link" : "Updates its link"}</span>
          <span className={`${CHIP} ${TONE[status.tone]}`}>{status.label}</span>
          {previewHtml !== undefined && (
            <button type="button" aria-expanded={open} className={`${QUIET_BUTTON} px-2 py-0.5 text-xs`} onClick={() => setOpen(!open)}>
              {open ? "Hide text" : "Show full text"}
            </button>
          )}
        </span>
      </div>
      {check.kind === "changed" && (
        <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
          Its draft was saved again, published or discarded, or its link revoked, since this was asked. Decline, and ask the agent to ask again.
        </p>
      )}
      {check.kind === "blocked" && (
        <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
          Preflight blocks it now. Open <a className={LINK} href={hashForDoc(doc.ref)}>{doc.ref}</a>&apos;s public preview to see why.
        </p>
      )}
      {check.kind === "ready" && check.warnings.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {check.warnings.map((finding, index) => (
            <li key={`${finding.rule}-${finding.line ?? "x"}-${index}`} className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <span className="font-medium">
                {PREFLIGHT_RULE_LABEL[finding.rule]}
                {finding.line === null ? "" : `, line ${finding.line}`}
              </span>
              : {finding.message}
              <span className="mt-0.5 block font-mono text-[11px] break-all opacity-90">{finding.excerpt}</span>
            </li>
          ))}
        </ul>
      )}
      {open && previewHtml !== undefined && (
        <iframe
          sandbox=""
          src={`data:text/html;charset=utf-8,${encodeURIComponent(previewHtml)}`}
          title={`Public text of ${doc.ref}`}
          className="mt-2 h-[26rem] w-full rounded-md border border-ink-200 bg-white dark:border-ink-700"
        />
      )}
    </li>
  );
}

/**
 * The Task's page for an agent's request to publish Docs (tasks/publishReview.ts): each Doc's full public text and
 * warnings, and the one approval, which confirms them, offered only once every Doc is still as asked.
 */
export function PublishDocsReview({ task, mayDecide }: { readonly task: TaskDto; readonly mayDecide: boolean }) {
  const { api, taskDrafts } = useSession();
  const queries = useQueryClient();
  const [sending, setSending] = useState<"approve" | "decline" | undefined>(undefined);
  // Keyed by the request: a list read for an earlier request is never taken for the one asked now.
  const review = useQuery({
    queryKey: ["tasks", "waiting-action", task.ref, task.waiting_event_id],
    queryFn: () => api.taskWaitingAction(task.ref),
    enabled: mayDecide,
  });
  const docs = review.data?.docs ?? [];
  const states = useQueries({
    queries: docs.map((doc) => ({ queryKey: ["docs", "publication", doc.ref], queryFn: () => api.docPublication(doc.ref) })),
  });
  if (!mayDecide) return null;
  const checks = docs.map((doc, index) => checkPublishDoc(doc, states[index]?.data));
  const approval = publishAck(task, review.data, checks);
  const unseen = review.data?.unseen_docs ?? 0;

  const decide = async (verb: "approve" | "decline"): Promise<void> => {
    setSending(verb);
    try {
      const changed =
        verb === "approve" && approval !== undefined
          ? await api.decideTask(task.ref, "approve", { waiting_event_id: approval.waitingEventId, publish_ack: approval.ack })
          : await api.decideTask(task.ref, "decline", task.waiting_event_id === null ? {} : { waiting_event_id: task.waiting_event_id });
      queries.setQueryData<TaskResponse>(["tasks", "one", task.ref], changed);
      taskDrafts.clearDecision(task.ref);
      void queries.invalidateQueries({ queryKey: ["tasks"] });
      void queries.invalidateQueries({ queryKey: ["inbox"] });
      void queries.invalidateQueries({ queryKey: ["docs", "publication"] });
    } catch (error) {
      reportFailure(`${task.ref} was not ${verb === "approve" ? "approved" : "declined"}`, messageOf(error));
      void queries.invalidateQueries({ queryKey: ["tasks"] });
    }
    setSending(undefined);
  };

  return (
    <div className="mt-2.5" data-publish-review={task.ref}>
      {review.isError ? (
        <p className="text-xs text-rose-700 dark:text-rose-300">The Docs could not be read: {messageOf(review.error)}</p>
      ) : (
        <ul className="space-y-1.5">
          {docs.map((doc, index) => (
            <HeldDocRow key={doc.doc_id} doc={doc} check={checks[index] ?? { kind: "loading" }} title={states[index]?.data?.draft?.title} previewHtml={states[index]?.data?.draft?.preview_html} />
          ))}
        </ul>
      )}
      {unseen > 0 && (
        <p className="mt-1.5 text-xs text-rose-700 dark:text-rose-300">
          {unseen} of its Docs {unseen === 1 ? "is" : "are"} not one you can see, so it cannot be approved here.
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button type="button" data-waiting-option="approved" className={PRIMARY_BUTTON} disabled={approval === undefined || sending !== undefined} aria-busy={sending === "approve"} onClick={() => void decide("approve")}>
          Confirm warnings and publish {docs.length} Doc{docs.length === 1 ? "" : "s"}
        </button>
        <button type="button" data-waiting-option="declined" className={OUTLINE_BUTTON} disabled={sending !== undefined} aria-busy={sending === "decline"} onClick={() => void decide("decline")}>
          Don&apos;t
        </button>
      </div>
    </div>
  );
}
