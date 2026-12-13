/**
 * The details behind a conversation's usage badge (T-586): what its Runs spent together, how they began, what the
 * transcripts of the newest record by part, and each Run with what started it. Logic and wording live in
 * `usage/conversationUsage.ts`.
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import type { ConversationContextResponse, ConversationRunDto } from "@pier/shared/protocol";

import { exactCount, lasted } from "../agents/agentDetails.ts";
import { estimateNote, formatTokenValue, tokensInFull } from "../agents/agentUsage.ts";
import {
  contextRows,
  conversationUsageKey,
  laterLine,
  missingLabel,
  rowText,
  runContextOf,
  startedByLine,
  startLabel,
  startsLine,
  summarizeContext,
  topParts,
  type ContextRow,
} from "../usage/conversationUsage.ts";
import { comparePeers, contextWithin, type PeerComparison } from "../usage/peerAdvice.ts";
import { ALERT, CHIP, formatTime, RuntimeIcon, TONE } from "./bits.tsx";
import { CostText, NOTE, UsageSummary } from "./UsageSummary.tsx";
import { messageOf, useDisplayTimeZone, useSession } from "./session.ts";

const CHARS_NOTE =
  "Characters of text the transcripts recorded, not tokens: a runtime may send one text to its model many times, or never, and its own system prompt and tool definitions are not recorded.";

const START_TONE: Readonly<Record<string, string>> = { fresh: TONE.amber, fresh_cold: TONE.amber, resumed: TONE.sea };

function Rows({ rows, max = 8 }: { readonly rows: readonly ContextRow[]; readonly max?: number }) {
  const shown = rows.slice(0, max);
  const rest = rows.slice(max);
  return (
    <ul className="mt-2 space-y-1.5">
      {shown.map((row) => (
        <li key={row.key} className="text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-ink-700 dark:text-ink-200" title={row.label}>
              {row.label}
            </span>
            <span className="shrink-0 text-ink-500 tabular-nums dark:text-ink-400" title={`${exactCount(row.chars)} characters`}>
              {rowText(row)}
            </span>
          </div>
          <div aria-hidden="true" className="mt-0.5 h-1 overflow-hidden rounded-full bg-ink-100 dark:bg-ink-800">
            <div className="h-full rounded-full bg-signal-400" style={{ width: `${Math.max(1, Math.round(row.share * 100))}%` }} />
          </div>
        </li>
      ))}
      {rest.length > 0 && <li className={NOTE}>and {rest.length} smaller parts</li>}
    </ul>
  );
}

function Composition({ context, error }: { readonly context: ConversationContextResponse | undefined; readonly error: unknown }) {
  if (error !== null && error !== undefined) {
    return <p className={`mt-2 ${NOTE}`}>Not available: {messageOf(error)}</p>;
  }
  if (context === undefined) return <p className={`mt-2 ${NOTE}`}>Reading the transcripts on each computer…</p>;
  const summary = summarizeContext(context);
  return (
    <>
      <p className={`mt-1 ${NOTE}`}>
        From {summary.coverage}
        {summary.partial && ", some only in part (a very long transcript is read up to its first 8 MB)"}
        {summary.compactions > 0 && `; the context was compacted ${summary.compactions} ${summary.compactions === 1 ? "time" : "times"}`}.
      </p>
      {summary.missing.length > 0 && (
        <ul className={`mt-1 list-disc pl-4 ${NOTE}`}>
          {summary.missing.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {summary.rows.length === 0 ? <p className={`mt-2 ${NOTE}`}>Nothing recorded to count.</p> : <Rows rows={summary.rows} />}
      <p className={`mt-2 leading-relaxed ${NOTE}`}>{CHARS_NOTE}</p>
    </>
  );
}

function Peers({ comparison }: { readonly comparison: PeerComparison }) {
  return (
    <section className="mt-5 border-t border-ink-200 pt-4 dark:border-ink-800" aria-label="Compared with similar conversations">
      <h3 className="text-sm font-semibold">Compared with similar conversations</h3>
      <p className={`mt-1 ${NOTE}`}>{comparison.heading}. The badge counts all time; this compares the same 30 days on both sides.</p>
      <table className="mt-2 w-full text-xs tabular-nums">
        <thead>
          <tr className="text-left text-ink-500 dark:text-ink-400">
            <th className="py-1 font-normal" />
            <th className="py-1 text-right font-normal">Here</th>
            <th className="py-1 text-right font-normal">Median</th>
          </tr>
        </thead>
        <tbody>
          {comparison.rows.map((row) => (
            <tr key={row.key} className="border-t border-ink-100 dark:border-ink-800">
              <td className="py-1">{row.label}</td>
              <td className={`py-1 text-right ${row.high ? "font-semibold text-amber-700 dark:text-amber-300" : ""}`}>
                {row.current}
                {row.high && <span className="sr-only"> (high)</span>}
              </td>
              <td className="py-1 text-right text-ink-500 dark:text-ink-400">{row.median ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {comparison.note !== null && <p className={`mt-2 ${NOTE}`}>{comparison.note}</p>}
      {comparison.advice.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {comparison.advice.map((line) => (
            <li key={line} className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs leading-relaxed text-amber-950 dark:bg-amber-400/10 dark:text-amber-100">
              {line}
            </li>
          ))}
        </ul>
      )}
      {comparison.note === null && !comparison.anyHigh && <p className={`mt-2 ${NOTE}`}>Nothing here is twice its median or more.</p>}
      {comparison.anyHigh && comparison.advice.length === 0 && (
        <p className={`mt-2 ${NOTE}`}>What is marked is twice its median or more; the numbers do not show why, so there is no advice.</p>
      )}
    </section>
  );
}

function RunRow({ run, context }: { readonly run: ConversationRunDto; readonly context: ConversationContextResponse | undefined }) {
  const { effective: timeZone } = useDisplayTimeZone();
  const [open, setOpen] = useState(false);
  const start = startLabel(run);
  const parts = runContextOf(context, run.id);
  return (
    <li className="px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {run.runtime !== null && <RuntimeIcon runtime={run.runtime} />}
        <span className="font-medium">{run.agent_handle}</span>
        <span className={`${CHIP} ${START_TONE[run.session_start ?? ""] ?? TONE.neutral}`} title={start.title}>
          {start.text}
        </span>
        <span className={`${NOTE} tabular-nums`}>
          {formatTime(run.started_at, new Date(), timeZone)} · {lasted(run.started_at, run.ended_at)}
        </span>
        <CostText cost={run.cost} className="ml-auto text-xs font-medium tabular-nums" />
      </div>
      <p className={`mt-1 tabular-nums ${NOTE}`} title={tokensInFull(run.tokens)}>
        {formatTokenValue(run.tokens.input)} in ({formatTokenValue(run.tokens.cache_read)} cache read, {formatTokenValue(run.tokens.cache_write)} cache
        write) · {formatTokenValue(run.tokens.output)} out
        {run.last_context_tokens !== null && ` · context ${formatTokenValue({ value: run.last_context_tokens, status: "complete" })} at its last turn`}
      </p>
      <p className={`mt-0.5 ${NOTE}`}>{startedByLine(run)}</p>
      <p className={`mt-0.5 ${NOTE}`}>{laterLine(run)}</p>
      {parts !== undefined && (
        <div className="mt-1">
          <button type="button" aria-expanded={open} onClick={() => setOpen((was) => !was)} className="text-xs font-medium text-ink-600 hover:underline dark:text-ink-300">
            {open ? "Hide what its transcript records" : "What its transcript records"}
          </button>
          {open &&
            (parts.parts === undefined ? (
              <p className={`mt-1 ${NOTE}`}>Not available: {missingLabel(parts.missing)}.</p>
            ) : (
              <Rows rows={contextRows([parts.parts])} max={12} />
            ))}
        </div>
      )}
    </li>
  );
}

export function ConversationUsageDetails({ conversationId }: { readonly conversationId: string }) {
  const { api } = useSession();
  const usage = useQuery({ queryKey: [...conversationUsageKey(conversationId), "details"], queryFn: () => api.conversationUsage(conversationId) });
  const context = useQuery({
    // Not under `conversation-usage`, which each change of Runs refreshes: this asks the computers to read transcripts.
    queryKey: ["conversation-context", conversationId],
    queryFn: () => api.conversationContext(conversationId),
    retry: false,
    staleTime: 60_000,
  });
  const peers = useQuery({ queryKey: [...conversationUsageKey(conversationId), "peers"], queryFn: () => api.conversationPeers(conversationId) });
  const data = usage.data;
  if (data === undefined) {
    return <p className={`px-4 py-4 ${usage.error === null ? "text-sm text-ink-500" : ALERT}`}>{usage.error === null ? "Loading…" : messageOf(usage.error)}</p>;
  }
  const composition = context.data === undefined ? undefined : summarizeContext(context.data);
  const rows = composition?.rows ?? [];
  // The advice compares the last 30 days: what the transcripts record counts only the Runs of that window too.
  const windowed =
    context.data === undefined || peers.data === undefined
      ? undefined
      : summarizeContext(contextWithin(context.data, new Map(data.runs.map((run) => [run.id, run.started_at])), peers.data.since, peers.data.current.runs));
  const comparison = peers.data === undefined ? null : comparePeers(peers.data, windowed);
  return (
    <div className="px-4 py-4">
      <div className="@container">
        <UsageSummary summary={data.total} />
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-ink-500 dark:text-ink-400">Sessions</dt>
        <dd className="tabular-nums">{startsLine(data.starts)}</dd>
        <dt className="text-ink-500 dark:text-ink-400">Turns</dt>
        <dd className="tabular-nums">{data.turns.value === null ? "Not numbered" : `${exactCount(data.turns.value)}${data.turns.status === "partial" ? " (some runs numbered none)" : ""}`}</dd>
        <dt className="text-ink-500 dark:text-ink-400">Largest parts</dt>
        <dd>{context.error !== null ? "Not available" : context.data === undefined ? "Reading…" : rows.length === 0 ? "Nothing recorded" : topParts(rows)}</dd>
      </dl>
      <p className={`mt-2 leading-relaxed ${NOTE}`}>{estimateNote(data.estimate)}</p>

      {comparison !== null && <Peers comparison={comparison} />}

      <section className="mt-5 border-t border-ink-200 pt-4 dark:border-ink-800" aria-label="What the transcripts record">
        <h3 className="text-sm font-semibold">What the transcripts record</h3>
        <Composition context={context.data} error={context.error} />
      </section>

      <section className="mt-5 border-t border-ink-200 pt-4 dark:border-ink-800" aria-label="Runs">
        <h3 className="text-sm font-semibold">
          Runs <span className={`${NOTE} font-normal`}>{data.more_runs ? `newest ${data.runs.length} of ${data.total.runs}` : data.total.runs}</span>
        </h3>
        <ul className="mt-2 divide-y divide-ink-100 overflow-hidden rounded-lg border border-ink-200 bg-white dark:divide-ink-800 dark:border-ink-800 dark:bg-ink-950/70">
          {data.runs.map((run) => (
            <RunRow key={run.id} run={run} context={context.data} />
          ))}
        </ul>
      </section>
    </div>
  );
}
