import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { PublicDocRefDto, PublicLinkingPageDto, PublishDocHeldDto, TaskDto, TaskResponse } from "@pier/shared/protocol";

import { hashForDoc } from "../routes.ts";
import { approveLabel, checkPublishDoc, PREFLIGHT_RULE_LABEL, publishAck, summarizePublish, summaryLine, type PublishDocCheck } from "../tasks/publishReview.ts";
import { CHIP, Icon, LINK, OUTLINE_BUTTON, PRIMARY_BUTTON, QUIET_BUTTON, REF, TONE } from "./bits.tsx";
import { reportFailure } from "./kit.tsx";
import { LINKED_FROM_NOTE, LINKED_FROM_NOTE_MANY, PublicDocRefs, PublicLinkedFrom } from "./PublicDocRefs.tsx";
import { messageOf, useSession } from "./session.ts";

const STATUS: Record<PublishDocCheck["kind"], { readonly tone: keyof typeof TONE; readonly label: string }> = {
  loading: { tone: "neutral", label: "Checking…" },
  changed: { tone: "rose", label: "Changed since asked" },
  blocked: { tone: "rose", label: "Blocked" },
  ready: { tone: "emerald", label: "Ready" },
};

function statusOf(check: PublishDocCheck, failed = false): { readonly tone: keyof typeof TONE; readonly label: string } {
  if (check.kind === "loading" && failed) return { tone: "rose", label: "Not checked" };
  if (check.kind !== "ready" || check.warnings.length === 0) return STATUS[check.kind];
  return { tone: "amber", label: `${check.warnings.length} warning${check.warnings.length === 1 ? "" : "s"}` };
}

interface HeldDocState {
  readonly title: string | undefined;
  /** Its public text and warnings could not be read; `retry` reads them again. */
  readonly failed: boolean;
  readonly retry: () => void;
  readonly previewHtml: string | undefined;
  readonly docRefs: readonly PublicDocRefDto[] | undefined;
  readonly linkedFrom: readonly PublicLinkingPageDto[] | undefined;
}

/** What needs the approver's eyes whether or not the row is open: approving confirms the warnings. */
function HeldDocNotes({ doc, check, state }: { readonly doc: PublishDocHeldDto; readonly check: PublishDocCheck; readonly state: HeldDocState }) {
  return (
    <>
      {check.kind === "loading" && state.failed && (
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-rose-700 dark:text-rose-300">
          Its public text and warnings could not be read, so it cannot be approved yet.
          <button type="button" className={`${QUIET_BUTTON} px-2 py-0.5 text-xs`} onClick={state.retry}>
            Try again
          </button>
        </p>
      )}
      {check.kind === "changed" && (
        <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
          Its draft was saved again, published or discarded, or its link revoked, since this was asked. Decline, and ask the agent to ask again.
        </p>
      )}
      {check.kind === "blocked" && (
        <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
          Preflight blocks it now. Open <a className={LINK} href={hashForDoc(doc.ref)}>{doc.ref}</a>&apos;s public preview to see why. Declining shows the
          agent that asked, and only it, what blocks each Doc.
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
    </>
  );
}

/** Where the Doc's references lead and which public pages name it, then its full public text. */
function HeldDocDetails({ doc, state, showText }: { readonly doc: PublishDocHeldDto; readonly state: HeldDocState; readonly showText: boolean }) {
  return (
    <>
      {state.docRefs !== undefined && state.docRefs.length > 0 && (
        <div className="mt-1.5">
          <PublicDocRefs refs={state.docRefs} />
        </div>
      )}
      {state.linkedFrom !== undefined && (
        <div className="mt-1.5">
          <PublicLinkedFrom pages={state.linkedFrom} note={false} />
        </div>
      )}
      {showText && state.previewHtml !== undefined && (
        <iframe
          sandbox=""
          src={`data:text/html;charset=utf-8,${encodeURIComponent(state.previewHtml)}`}
          title={`Public text of ${doc.ref}`}
          className="mt-2 h-[26rem] w-full rounded-md border border-ink-200 bg-white dark:border-ink-700"
        />
      )}
    </>
  );
}

/** One Doc asked alone: a card with everything shown, and its full text a click away. */
function HeldDocCard({ doc, check, state }: { readonly doc: PublishDocHeldDto; readonly check: PublishDocCheck; readonly state: HeldDocState }) {
  const [open, setOpen] = useState(false);
  const status = statusOf(check, state.failed);
  // A changed Doc's text, as read before, is not what it is now: it is not shown.
  const readable = check.kind === "ready" || check.kind === "blocked";
  return (
    <div className="rounded-md bg-white/70 px-2.5 py-2 ring-1 ring-ink-200 ring-inset dark:bg-ink-950/40 dark:ring-ink-700/60" data-publish-doc={doc.ref}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {/* The title keeps room; on a narrow screen the chips go under it. */}
        <span className="flex min-w-0 flex-1 basis-56 items-center gap-2">
          <a className={REF} href={hashForDoc(doc.ref)}>
            {doc.ref}
          </a>
          <span className="min-w-0 truncate text-[13px] font-medium">{state.title ?? ""}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <span className={`${CHIP} ${TONE.neutral}`}>{doc.new_link ? "New link" : "Updates its link"}</span>
          <span className={`${CHIP} ${TONE[status.tone]}`}>{status.label}</span>
          {readable && state.previewHtml !== undefined && (
            <button type="button" aria-expanded={open} className={`${QUIET_BUTTON} px-2 py-0.5 text-xs`} onClick={() => setOpen(!open)}>
              {open ? "Hide text" : "Show full text"}
            </button>
          )}
        </span>
      </div>
      <HeldDocNotes doc={doc} check={check} state={state} />
      {readable && <HeldDocDetails doc={doc} state={state} showText={open} />}
    </div>
  );
}

/**
 * One Doc of several: a line of the list, its warnings or why it cannot go under it, and the rest (references, the
 * pages that name it, its full text) when opened.
 */
function HeldDocLine({ doc, check, state, linkChip }: { readonly doc: PublishDocHeldDto; readonly check: PublishDocCheck; readonly state: HeldDocState; readonly linkChip: boolean }) {
  const [open, setOpen] = useState(false);
  const status = statusOf(check, state.failed);
  // A changed Doc's text, as read before, is not what it is now: it does not open.
  const opens = check.kind === "ready" || check.kind === "blocked";
  return (
    <li className="px-2.5 py-1.5" data-publish-doc={doc.ref}>
      <div className="flex min-w-0 items-center gap-2">
        <a className={`${REF} shrink-0`} href={hashForDoc(doc.ref)}>
          {doc.ref}
        </a>
        <button
          type="button"
          aria-expanded={open}
          disabled={!opens}
          title={opens ? (open ? "Hide its details and full text" : "Show its details and full text") : undefined}
          className="group flex min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:outline-2 focus-visible:outline-signal-500 focus-visible:outline-solid enabled:cursor-pointer"
          onClick={() => setOpen(!open)}
        >
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium group-enabled:group-hover:underline">{state.title ?? ""}</span>
          {linkChip && <span className={`${CHIP} ${TONE.neutral} shrink-0`}>{doc.new_link ? "New link" : "Updates its link"}</span>}
          <span className={`${CHIP} ${TONE[status.tone]} shrink-0`}>{status.label}</span>
          <Icon name="chevronDown" className={`size-3.5 shrink-0 text-ink-500 ${open ? "rotate-180" : ""} ${opens ? "" : "invisible"}`} />
        </button>
      </div>
      <HeldDocNotes doc={doc} check={check} state={state} />
      {open && opens && <HeldDocDetails doc={doc} state={state} showText />}
    </li>
  );
}

/**
 * The Task's page for an agent's request to publish Docs (tasks/publishReview.ts): each Doc's full public text and
 * warnings, and the one approval, which confirms them, offered only once every Doc is still as asked.
 */
export function PublishDocsReview({ task, mayDecide, onDiscuss }: { readonly task: TaskDto; readonly mayDecide: boolean; readonly onDiscuss?: (() => void) | undefined }) {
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
  // Read once per request, not on every change to any Doc or each time the window is focused again: each read runs
  // preflight on the server, and approving checks every Doc again there anyway, refusing one that changed.
  const states = useQueries({
    queries: docs.map((doc) => ({
      queryKey: ["publish-review", task.waiting_event_id, doc.ref],
      queryFn: () => api.docPublication(doc.ref),
      staleTime: Infinity,
      refetchOnWindowFocus: false,
    })),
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
      // A Doc may have changed since it was read: read them all again, to show which.
      void queries.invalidateQueries({ queryKey: ["publish-review"] });
    }
    setSending(undefined);
  };

  const summary = summarizePublish(docs, checks);
  const many = docs.length > 1;
  const stateOf = (doc: PublishDocHeldDto, index: number): HeldDocState => {
    const read = states[index];
    const draft = read?.data?.draft ?? undefined;
    return {
      // The list's title is the draft's as it is now; the text read before is only shown while the Doc is unchanged.
      title: doc.title ?? draft?.title,
      failed: read?.isError === true && read.data === undefined,
      retry: () => void read?.refetch(),
      previewHtml: draft?.preview_html,
      docRefs: draft?.doc_refs,
      linkedFrom: read?.data?.linked_from,
    };
  };
  // A link chip on each line only when the Docs differ; otherwise the summary says it once.
  const linkChips = summary.newLinks > 0 && summary.newLinks < summary.total;

  const actions = (
    <div className={`${many ? "mt-2" : "mt-2.5"} flex flex-wrap items-center gap-2`}>
      <button type="button" data-waiting-option="approved" className={PRIMARY_BUTTON} disabled={approval === undefined || sending !== undefined} aria-busy={sending === "approve"} onClick={() => void decide("approve")}>
        {approveLabel(summary)}
      </button>
      <button type="button" data-waiting-option="declined" className={OUTLINE_BUTTON} disabled={sending !== undefined} aria-busy={sending === "decline"} onClick={() => void decide("decline")}>
        Don&apos;t
      </button>
      {onDiscuss !== undefined && (
        <button type="button" className={QUIET_BUTTON} disabled={sending !== undefined} onClick={onDiscuss}>
          Discuss first…
        </button>
      )}
    </div>
  );
  const unseenNote = unseen > 0 && (
    <p className="mt-1.5 text-xs text-rose-700 dark:text-rose-300">
      {unseen} of its Docs {unseen === 1 ? "is" : "are"} not one you can see, so it cannot be approved here.
    </p>
  );

  if (review.isError) {
    return (
      <div className="mt-2.5" data-publish-review={task.ref}>
        <p className="text-xs text-rose-700 dark:text-rose-300">The Docs could not be read: {messageOf(review.error)}</p>
        {actions}
      </div>
    );
  }

  if (!many) {
    return (
      <div className="mt-2.5" data-publish-review={task.ref}>
        {docs.map((doc, index) => (
          <HeldDocCard key={doc.doc_id} doc={doc} check={checks[index] ?? { kind: "loading" }} state={stateOf(doc, index)} />
        ))}
        {unseenNote}
        <p className="mt-2 text-xs text-ink-600 dark:text-ink-300">{LINKED_FROM_NOTE}</p>
        {actions}
      </div>
    );
  }

  // Several Docs: what the request comes to and the buttons first, then the list to look through, one line a Doc.
  return (
    <div className="mt-2.5" data-publish-review={task.ref}>
      <p className="text-xs font-medium text-ink-700 dark:text-ink-200" data-publish-summary>
        {summaryLine(summary)}
      </p>
      {actions}
      {unseenNote}
      <p className="mt-1.5 text-xs text-ink-600 dark:text-ink-300">{LINKED_FROM_NOTE_MANY}</p>
      <ul className="mt-2 divide-y divide-ink-200 rounded-md bg-white/70 ring-1 ring-ink-200 ring-inset dark:divide-ink-700/60 dark:bg-ink-950/40 dark:ring-ink-700/60">
        {docs.map((doc, index) => (
          <HeldDocLine key={doc.doc_id} doc={doc} check={checks[index] ?? { kind: "loading" }} state={stateOf(doc, index)} linkChip={linkChips} />
        ))}
      </ul>
    </div>
  );
}
