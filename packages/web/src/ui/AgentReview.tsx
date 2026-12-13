import { useId, useState } from "react";

import type { AgentReview as ReviewRow, ReviewExample, ReviewPeriod } from "@pier/shared/protocol";

import { exactCost } from "../agents/agentUsage.ts";
import {
  contactKinds, evidenceHash, exampleLabel, examplesFor, reviewCue, reviewSummary, usageText, workKinds,
} from "../manage/review.ts";
import { hashForAgentReview, hashForCollab, hashForManageUsage, MANAGE_HASH, navigateHash } from "../routes.ts";
import { formatSpan } from "../tasks/flow.ts";
import { formatFullDateTime, formatTime } from "../time.ts";
import { formatCompactTokens } from "../usage/workspaceUsage.ts";
import { ALERT, Avatar, BackLink, HEADER, Icon, LINK, PAGE_TITLE, QUIET_BUTTON } from "./bits.tsx";
import { Segmented } from "./Segmented.tsx";
import { messageOf, useAgentReview, useDisplayTimeZone } from "./session.ts";

const MUTED = "text-xs leading-5 text-ink-500 dark:text-ink-400";
const RULE = "border-ink-200 dark:border-ink-800";
const GRID = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-3 @3xl:grid-cols-[1fr_2.4fr_1fr_0.55fr_1.6fr] @3xl:gap-x-4 @3xl:px-4";
const EVIDENCE = "text-sky-800 hover:underline underline-offset-2 dark:text-sky-300";

export function AgentReview({ period }: { readonly period: ReviewPeriod }) {
  const { effective: zone } = useDisplayTimeZone();
  const query = useAgentReview(period);
  const data = query.data;
  const refresh = () => void query.refetch();
  return (
    <>
      <header className={HEADER}>
        <BackLink href={MANAGE_HASH} label="Back to Manage" always />
        <h1 className={PAGE_TITLE}>Agent review</h1>
        <div className="ml-auto">
          <Segmented
            label="Review period"
            options={["7d", "30d"] as const}
            labels={{ "7d": "7 days", "30d": "30 days" }}
            shortLabels={{ "7d": "7d", "30d": "30d" }}
            value={period}
            onChange={(next) => navigateHash(hashForAgentReview(next), "replace")}
          />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="@container mx-auto w-full max-w-6xl space-y-3 px-3 py-3 sm:px-5 sm:py-4">
          <nav aria-label="Review tools" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <a className={LINK} href={hashForManageUsage({ period, by: "agent" })}>Token usage</a>
            <a className={LINK} href={hashForCollab(period)}>Collab</a>
            <button type="button" className={`${QUIET_BUTTON} ml-auto`} onClick={refresh} disabled={query.isFetching}>
              {query.isFetching ? "Loading…" : "Refresh"}
            </button>
          </nav>
          {query.isError && (
            <div role="alert" className={ALERT}>
              {data ? "The previous review is still shown." : "Could not load this review."} {messageOf(query.error)}{" "}
              <button type="button" className={LINK} onClick={refresh} disabled={query.isFetching}>Try again</button>
            </div>
          )}
          {data && (
            <>
              <details className={MUTED}>
                <summary className="cursor-pointer">
                  {data.agents.length} {data.agents.length === 1 ? "agent" : "agents"} · Last {period === "7d" ? 7 : 30} days · How to read these records
                </summary>
                <div className="mt-1 max-w-3xl space-y-1">
                  <p>{formatFullDateTime(data.since, zone)} – {formatFullDateTime(data.until, zone)}</p>
                  <p>Only visible records count. Merges are dated when recorded in Pier and attributed to the current Task assignee.
                    Other PRs may be missing. Build checks require a matching repository and a recorded merge commit.</p>
                  <p>Approved counts Tasks completed in this window with your approval in the same window that are still done.
                    Approval grants permission, which can come before delivery. Follow answers to see whether anyone acted on them.</p>
                  <p>Costs are API list-price estimates. Partial amounts are lower bounds. Usage includes private Runs and
                    counts Runs started in this window. Elapsed times include idle time and can overlap.</p>
                  <p>Asks are formal requests for your answer or approval. Waits measure Task delays, including open requests.
                    Repeat requests count three or more asks from one agent to another on one Task.
                    A mention immediately before an ask must be within two minutes. Check the context before judging either pattern.</p>
                </div>
              </details>
              {data.agents.length === 0 ? (
                <p className="py-6 text-center text-sm">There are no agents to review.</p>
              ) : (
                <section aria-label="Agents by name" className={`rounded-xl border bg-white dark:bg-ink-950 ${RULE}`}>
                  <div aria-hidden="true" className={`${GRID} ${MUTED} hidden bg-ink-50 py-2 font-medium @3xl:grid rounded-t-xl dark:bg-ink-900`}>
                    <span>Agent</span><span>Recorded work</span><span>Est. cost</span><span>Asked you</span><span>Collaboration</span>
                  </div>
                  {data.agents.map((row) => <AgentLine key={row.handle} row={row} zone={zone} />)}
                </section>
              )}
              <p className={MUTED}>
                Pier may miss unlinked work. Costs use API list prices. Open an agent to check the evidence.
              </p>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export function AgentLine({ row, zone }: { readonly row: ReviewRow; readonly zone: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const work = examplesFor(row, workKinds);
  const first = work[0];
  const cue = reviewCue(row);
  const usage = usageText(row.usage);
  return (
    <article className={`border-t ${RULE} first-of-type:border-t-0 @3xl:first-of-type:border-t`} aria-label={`@${row.handle}`}>
      <div className={`${GRID} items-center py-3 text-sm tabular-nums`}>
        <button
          type="button"
          aria-label={`Review @${row.handle}`}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          className="flex min-h-10 min-w-0 items-center gap-1.5 text-left font-semibold hover:underline"
          onClick={() => setOpen(!open)}
        >
          <Icon name="next" className={`size-3.5 shrink-0 text-ink-500 ${open ? "rotate-90" : ""}`} />
          <Avatar handle={row.handle} agent seed={row.avatar_seed} size="small" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{row.handle}</span>
        </button>
        <div className="col-span-2 min-w-0 @3xl:col-span-1">
          <p className="font-medium [overflow-wrap:anywhere]">{reviewSummary(row)}</p>
          {first && (
            <a href={evidenceHash(first)} className={`${EVIDENCE} block truncate text-xs leading-5`} title={first.text}>
              {first.target} · {exampleLabel[first.kind]} · {first.text}
            </a>
          )}
        </div>
        <div className="col-start-2 row-start-1 text-right @3xl:col-auto @3xl:row-auto @3xl:text-left" title={exactCost(row.usage.cost)}>
          <div className="font-medium"><span className="sr-only">Estimated cost </span>{usage.cost}</div>
          <div className={MUTED}>{usage.tokens}</div>
        </div>
        <div className={`${MUTED} @3xl:text-sm @3xl:text-ink-900 @3xl:dark:text-ink-100`}>
          <span className="@3xl:sr-only">Asked you </span>{row.asks}
          <span className="@3xl:sr-only"> {row.asks === 1 ? "time" : "times"}</span>
        </div>
        <div className="col-span-2 min-w-0 text-[13px] leading-5 [overflow-wrap:anywhere] @3xl:col-span-1">
          {cue.item ? (
            <a className={EVIDENCE} href={evidenceHash(cue.item)}>
              <span className="font-medium">{cue.item.target}</span> · {cue.text}
            </a>
          ) : <span className={MUTED}>{cue.text}</span>}
        </div>
      </div>
      {open && (
        <div id={id} className={`border-t ${RULE} space-y-3 bg-ink-50/70 p-3 text-sm @3xl:p-4 dark:bg-ink-900/60`}>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] tabular-nums">
            <span>{row.completed} completed · {row.reopened} reopened · {row.closed_prs} closed {row.closed_prs === 1 ? "PR" : "PRs"} without a recorded merge</span>
            <span>{row.chats} DMs or mentions to you · {row.asks ? formatSpan(row.wait_ms) : "0m"} waiting for you</span>
            <span>{row.paired_mentions} {row.paired_mentions === 1 ? "mention" : "mentions"} before asks · {row.repeated_pairs} repeat request {row.repeated_pairs === 1 ? "group" : "groups"}</span>
          </div>
          <div className="grid gap-4 @3xl:grid-cols-2">
            <EvidenceList title="Work and answers" examples={work} zone={zone} />
            <EvidenceList title="Collaboration and rework" examples={examplesFor(row, contactKinds)} zone={zone} />
          </div>
          <div className={MUTED}>
            <p>{row.runtime && `${row.runtime} · `}{row.usage.runs} {row.usage.runs === 1 ? "Run" : "Runs"} · {row.failed_runs} failed · {row.usage.runs ? formatSpan(row.elapsed_ms) : "0m"} elapsed
              {row.last_run && ` · Last started ${formatFullDateTime(row.last_run, zone)}`}</p>
            {row.hidden_runs > 0 && <p>{row.hidden_runs} private {row.hidden_runs === 1 ? "Run contributes" : "Runs contribute"} to usage without showing their work.</p>}
            <p>Examples show up to two per kind. Each token count covers this agent’s Runs started in that conversation. Examples from the same conversation share the total.</p>
          </div>
        </div>
      )}
    </article>
  );
}

function EvidenceList({ title, examples, zone }: {
  readonly title: string;
  readonly examples: readonly ReviewExample[];
  readonly zone: string;
}) {
  return (
    <div className="min-w-0">
      <h2 className="mb-1 font-semibold">{title}</h2>
      {examples.length === 0 && <p className={MUTED}>No visible records in this period.</p>}
      <ul className="space-y-2">
        {examples.map((item) => (
          <li key={`${item.kind}:${item.target}:${item.seq}:${item.text}`} className="text-[13px] leading-5 [overflow-wrap:anywhere]">
            <a className={LINK} href={evidenceHash(item)}>{item.target}{item.seq !== null && `:${item.seq}`}</a>
            <span className={MUTED}> · {exampleLabel[item.kind]}
              {item.deployed !== undefined && (item.deployed ? " · In build" : " · Outside build")}
              {item.tokens !== undefined && ` · ${formatCompactTokens(item.tokens)} tokens`}
              {" · "}<time title={formatFullDateTime(item.at, zone)} dateTime={item.at}>{formatTime(item.at, new Date(), zone)}</time>
            </span>
            <p>{item.text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
