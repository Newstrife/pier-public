import { useMemo, useRef, useState } from "react";

import { COLLAB_KINDS, type CollabEdgeDto, type CollabItemDto, type CollabKind, type CollabResponse } from "@pier/shared/protocol";

import { exactCount } from "../agents/agentDetails.ts";
import {
  COLLAB_PERIODS,
  dealingsOf,
  describeCounts,
  interactionCounts,
  PERIOD_LABEL,
  sinceOf,
  totalOf,
  type CollabPeriod,
  type Partner,
} from "../collab/graph.ts";
import { withMessage } from "../routeHash.ts";
import { BOARD_HASH, hashForCollab, hashForTarget, hashForTaskView, navigateHash } from "../routes.ts";
import { formatSpan } from "../tasks/flow.ts";
import { ALERT, BackLink, CHIP, formatTime, HEADER, LINK, QUIET_BUTTON, TONE } from "./bits.tsx";
import { CollabMap, sameEdge, type Selected } from "./CollabMap.tsx";
import { Segmented } from "./Segmented.tsx";
import { messageOf, useCollab, useCollabItems, useDisplayTimeZone } from "./session.ts";

const PANEL = "min-w-0 rounded-xl border border-ink-200 bg-white shadow-xs dark:border-ink-800 dark:bg-ink-950";
const NOTE = "text-xs text-ink-500 dark:text-ink-400";
const KIND_COLOR: Record<CollabKind, string> = {
  mention: "bg-sky-700 dark:bg-sky-500",
  dm: "bg-teal-500 dark:bg-teal-400",
  task: "bg-amber-500 dark:bg-amber-400",
  ask: "bg-violet-400",
};
const KIND_NAME: Record<CollabKind, string> = { mention: "Mentions", dm: "DMs", task: "Tasks", ask: "Asks" };
const KIND_LABEL: Record<CollabKind, string> = { mention: "@", dm: "DM", task: "Task", ask: "Ask" };
const KIND_TONE: Record<CollabKind, string> = { mention: TONE.neutral, dm: TONE.neutral, task: TONE.sea, ask: TONE.amber };
const SECTION_TITLE = "text-xs font-semibold tracking-wide text-ink-500 uppercase dark:text-ink-400";
const ROW_BUTTON =
  "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm pointer-coarse:min-h-11 hover:bg-ink-50 focus-visible:bg-ink-50 dark:hover:bg-ink-900/60 dark:focus-visible:bg-ink-900/60";

/**
 * Who reached whom (T-251): a ring of everyone who reached or was reached in the period, a line for each
 * direction as thick as how often, and the lines listed. Choosing a line lists each time, and choosing someone
 * shows their dealings.
 */
export function Collab({ period }: { readonly period: CollabPeriod }) {
  const { effective: timeZone } = useDisplayTimeZone();
  const [asOf, setAsOf] = useState(() => Date.now());
  const since = useMemo(() => sinceOf(period, new Date(asOf), timeZone).toISOString(), [period, asOf, timeZone]);
  const collab = useCollab(since, asOf);
  const [choice, setChoice] = useState<Selected>();
  const [hovered, setHovered] = useState<Selected>();
  const data = collab.data;
  const selected = choice?.kind === "actor"
    ? data?.actors.some(({ handle }) => handle === choice.handle) ? choice : undefined
    : data?.edges.some((edge) => sameEdge(choice, edge)) ? choice : undefined;
  const detail = useRef<HTMLElement>(null);
  const select = (next: Selected | undefined): void => {
    setHovered(undefined);
    setChoice(next);
    // A line deep in the list may be below the fold when the shorter detail replaces it.
    requestAnimationFrame(() => {
      const panel = detail.current;
      if (!panel) return;
      panel.focus({ preventScroll: true });
      panel.querySelector("h2")?.scrollIntoView({ block: "nearest" });
    });
  };

  return (
    <>
      <header className={HEADER}>
        <BackLink href={BOARD_HASH} label="Back to the Board" always />
        <h1 className="text-[15px] font-semibold">Collab</h1>
        <Segmented
          label="Period"
          options={COLLAB_PERIODS}
          labels={PERIOD_LABEL}
          value={period}
          onChange={(each) => {
            setAsOf(Date.now());
            setHovered(undefined);
            navigateHash(hashForCollab(each), "replace");
          }}
        />
        <div className="ml-auto flex items-center gap-2 text-xs text-ink-500 dark:text-ink-400">
          {data !== undefined && <span className="max-sm:hidden">as of {formatTime(data.until, new Date(), timeZone)}</span>}
          <button type="button" className={`${QUIET_BUTTON} text-xs`} disabled={collab.isFetching} onClick={() => setAsOf(Date.now())}>
            {collab.isFetching ? "Loading…" : "Refresh"}
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {data === undefined ? (
          collab.error === null ? (
            <p className="p-4 text-sm text-ink-500">Loading…</p>
          ) : (
            <p role="alert" className={`p-4 ${ALERT}`}>
              {messageOf(collab.error)}
            </p>
          )
        ) : data.edges.length === 0 ? (
          <div className={`mx-auto mt-6 w-[calc(100%-1.5rem)] max-w-md p-6 text-center ${PANEL}`}>
            <h2 className="text-sm font-semibold">No visible interactions</h2>
            <p className={`mt-1 ${NOTE}`}>No mentions, direct messages, Task assignments or questions were visible in this period.</p>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-6xl px-3 py-3 sm:px-5 sm:py-4">
            <Overview data={data} />
            <div className="mt-3 grid items-start gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(20rem,1fr)] lg:gap-4">
              <CollabMap data={data} selected={selected} hovered={hovered} onSelect={select} onHover={setHovered} />
              <aside ref={detail} tabIndex={-1} className={`${PANEL} overflow-clip outline-none`}>
                {selected?.kind === "edge" ? (
                  <EdgeDetail data={data} from={selected.from} to={selected.to} onClose={() => select(undefined)} onSelect={select} />
                ) : selected?.kind === "actor" ? (
                  <ActorDetail data={data} handle={selected.handle} onClose={() => select(undefined)} onSelect={select} />
                ) : (
                  <EdgeList edges={data.edges} hovered={hovered} onSelect={select} onHover={setHovered} />
                )}
              </aside>
            </div>
            <p className={`mt-3 ${NOTE}`}>
              Each recipient counts once per message. DMs exclude mentions. Tasks include assignments and reassignments. Asks include reviews.
            </p>
          </div>
        )}
      </div>
    </>
  );
}

function Mix({ counts, max }: { readonly counts: Pick<CollabEdgeDto, CollabKind>; readonly max: number }) {
  return (
    <span aria-hidden="true" className="flex h-1.5 overflow-hidden rounded-sm bg-ink-100 dark:bg-ink-800">
      {COLLAB_KINDS.map((kind) => (
        <span key={kind} className={KIND_COLOR[kind]} style={{ width: `${counts[kind] / max * 100}%` }} />
      ))}
    </span>
  );
}

function Overview({ data }: { readonly data: CollabResponse }) {
  const counts = useMemo(() => interactionCounts(data.edges), [data]);
  const total = totalOf(counts);
  const { effective: timeZone } = useDisplayTimeZone();
  return (
    <section aria-label="Interactions by kind" className={`${PANEL} grid items-center gap-2 px-3 py-2.5 tabular-nums sm:grid-cols-[1fr_2fr] sm:gap-6 sm:px-5 sm:py-4`}>
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-semibold tracking-tight sm:text-3xl">{exactCount(total)}</span>
        <h2 className="text-sm font-medium">{total === 1 ? "interaction" : "interactions"}</h2>
        <span className={`ml-auto sm:hidden ${NOTE}`}>as of {formatTime(data.until, new Date(), timeZone)}</span>
      </div>
      <div>
        <dl className="mb-2 flex flex-wrap justify-between gap-1 text-xs">
          {COLLAB_KINDS.map((kind) => (
            <div key={kind} className="flex items-center gap-1 sm:gap-1.5">
              <dt className="flex items-center gap-1 text-ink-600 dark:text-ink-300">
                <span className={`size-2 rounded-xs ${KIND_COLOR[kind]}`} />{KIND_NAME[kind]}
              </dt>
              <dd className="font-semibold sm:text-sm">{exactCount(counts[kind])}</dd>
            </div>
          ))}
        </dl>
        <Mix counts={counts} max={total} />
      </div>
    </section>
  );
}

function EdgeList({
  edges,
  hovered,
  onSelect,
  onHover,
}: {
  readonly edges: readonly CollabEdgeDto[];
  readonly hovered: Selected | undefined;
  onSelect(selected: Selected): void;
  onHover(hovered: Selected | undefined): void;
}) {
  const max = edges[0] ? totalOf(edges[0]) : 1;
  return (
    <section aria-label="Lines, the busiest first">
      <h2 className="flex scroll-my-10 items-baseline gap-2 px-3 py-3 text-sm font-semibold sm:px-4">
        Busiest connections <span className={`font-normal ${NOTE}`}>{exactCount(edges.length)}</span>
      </h2>
      <ol className="divide-y divide-ink-100 border-t border-ink-100 dark:divide-ink-800 dark:border-ink-800">
        {edges.map((edge) => {
          const target: Selected = { kind: "edge", from: edge.from, to: edge.to };
          return (
            <li key={`${edge.from} ${edge.to}`}>
              <button
                type="button"
                className={`block w-full px-3 py-2.5 text-left tabular-nums -outline-offset-2 sm:px-4 ${
                  sameEdge(hovered, edge) ? "bg-signal-50 dark:bg-signal-950/50" : "hover:bg-ink-50 dark:hover:bg-ink-900"
                }`}
                onClick={() => onSelect(target)}
                onPointerEnter={(event) => { if (event.pointerType !== "touch") onHover(target); }}
                onPointerLeave={() => onHover(undefined)}
                onFocus={() => onHover(target)}
                onBlur={() => onHover(undefined)}
              >
                <span className="mb-1.5 flex items-baseline gap-2 text-sm font-medium">
                  <span className="min-w-0 wrap-anywhere">@{edge.from} <span className="text-signal-600 dark:text-signal-400">→</span> @{edge.to}</span>
                  <span className="ml-auto font-semibold">{exactCount(totalOf(edge))}</span>
                </span>
                <Mix counts={edge} max={max} />
                <span className={`mt-1 block ${NOTE}`}>
                  {describeCounts(edge)}
                  {edge.ask > 0 && ` · waited ${formatSpan(edge.ask_waited_ms)}${edge.ask_open > 0 ? `, ${edge.ask_open} still waiting` : ""}`}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function DetailHeader({ title, subtitle, onClose }: { readonly title: string; readonly subtitle: string; readonly onClose: () => void }) {
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1 wrap-anywhere">
        <h2 className="scroll-my-16 text-base font-semibold text-ink-900 dark:text-ink-50">{title}</h2>
        <p className="text-xs text-ink-500 dark:text-ink-400">{subtitle}</p>
      </div>
      <button type="button" className={`${QUIET_BUTTON} shrink-0 text-xs`} onClick={onClose}>
        All lines
      </button>
    </div>
  );
}

function EdgeDetail({
  data,
  from,
  to,
  onClose,
  onSelect,
}: {
  readonly data: CollabResponse;
  readonly from: string;
  readonly to: string;
  readonly onClose: () => void;
  readonly onSelect: (selected: Selected) => void;
}) {
  const edge = data.edges.find((each) => each.from === from && each.to === to);
  // The span the map was read for, so the list says the same as the line, however long the page stays open.
  const items = useCollabItems({ since: data.since, until: data.until, from, to });
  const back = data.edges.find((each) => each.from === to && each.to === from);
  return (
    <section className="p-4" aria-label={`@${from} → @${to}`}>
      <DetailHeader
        title={`@${from} → @${to} · ${exactCount(edge ? totalOf(edge) : 0)}`}
        subtitle={
          edge === undefined
            ? "Nothing in this period."
            : `${describeCounts(edge)}${edge.ask > 0 ? ` · their questions waited ${formatSpan(edge.ask_waited_ms)}` : ""}`
        }
        onClose={onClose}
      />
      <p className="mt-1 text-xs">
        {back !== undefined && (
          <button type="button" className={LINK} onClick={() => onSelect({ kind: "edge", from: to, to: from })}>
            The other way · {totalOf(back)}
          </button>
        )}
      </p>
      {items.data === undefined ? (
        items.error === null ? (
          <p className="mt-2 text-sm text-ink-500">Loading…</p>
        ) : (
          <p role="alert" className={`mt-2 ${ALERT}`}>
            {messageOf(items.error)}
          </p>
        )
      ) : (
        <>
          {items.data.total > items.data.items.length && (
            <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
              Showing the latest {items.data.items.length} of {items.data.total}.
            </p>
          )}
          <ol className="mt-3 divide-y divide-ink-100 dark:divide-ink-800">
            {items.data.items.map((item) => (
              <CollabItem key={`${item.target} ${item.seq} ${item.kind}`} item={item} until={data.until} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function CollabItem({ item, until }: { readonly item: CollabItemDto; readonly until: string }) {
  const { effective: timeZone } = useDisplayTimeZone();
  return (
    <li className="py-2.5 text-xs wrap-anywhere">
      <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className={`${CHIP} ${KIND_TONE[item.kind]}`}>{KIND_LABEL[item.kind]}</span>
        <a href={withMessage(hashForTarget(item.target), item.seq)} className={`font-mono ${LINK}`}>
          {item.ref}
        </a>
        <span className="text-ink-500 dark:text-ink-400">{formatTime(item.at, new Date(until), timeZone)}</span>
        {item.waited_ms !== null && (
          <span className={item.open ? `${CHIP} ${TONE.amber}` : "text-ink-500 dark:text-ink-400"}>
            {item.open ? `still waiting · ${formatSpan(item.waited_ms)}` : `waited ${formatSpan(item.waited_ms)}`}
          </span>
        )}
        {item.kind === "ask" && item.task !== null && (
          <a href={hashForTaskView(item.task, "flow")} className={LINK}>
            Flow
          </a>
        )}
      </p>
      <p className="mt-1 line-clamp-2 text-[13px] leading-5 wrap-anywhere text-ink-600 dark:text-ink-300">{item.excerpt}</p>
    </li>
  );
}

function PartnerList({
  title,
  incoming,
  max,
  partners,
  edgeOf,
  onSelect,
}: {
  readonly title: string;
  readonly incoming?: boolean;
  readonly max: number;
  readonly partners: readonly Partner[];
  readonly edgeOf: (partner: string) => Selected;
  readonly onSelect: (selected: Selected) => void;
}) {
  if (partners.length === 0) return null;
  return (
    <div className="mt-3">
      <h3 className={SECTION_TITLE}>{title}</h3>
      <ul className="mt-1">
        {partners.map((partner) => (
          <li key={partner.handle}>
            <button type="button" className={ROW_BUTTON} onClick={() => onSelect(edgeOf(partner.handle))}>
              <span className="min-w-0 flex-1 wrap-anywhere">@{partner.handle}</span>
              <span aria-hidden="true" className="h-1.5 w-1/3 overflow-hidden rounded-sm bg-ink-100 dark:bg-ink-800">
                <span className={`block h-full rounded-sm ${incoming ? KIND_COLOR.dm : KIND_COLOR.mention}`} style={{ width: `${partner.total / max * 100}%` }} />
              </span>
              <span className="min-w-8 shrink-0 text-right font-semibold tabular-nums">{exactCount(partner.total)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ActorDetail({
  data,
  handle,
  onClose,
  onSelect,
}: {
  readonly data: CollabResponse;
  readonly handle: string;
  readonly onClose: () => void;
  readonly onSelect: (selected: Selected) => void;
}) {
  const actor = data.actors.find((each) => each.handle === handle);
  const dealings = dealingsOf(handle, data.edges);
  const max = Math.max(1, dealings.reached[0]?.total ?? 0, dealings.reachedBy[0]?.total ?? 0);
  return (
    <section className="p-4" aria-label={`Dealings of @${handle}`}>
      <DetailHeader title={`@${handle}`} subtitle={actor?.display_name ?? ""} onClose={onClose} />
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="font-medium text-sky-700 dark:text-sky-400">Sent · {exactCount(totalOf(dealings.out))}</dt>
        <dd>{describeCounts(dealings.out)}</dd>
        <dt className="font-medium text-teal-700 dark:text-teal-400">Received · {exactCount(totalOf(dealings.in))}</dt>
        <dd>{describeCounts(dealings.in)}</dd>
        <dt className="text-ink-500 dark:text-ink-400">Waited on others</dt>
        <dd>{formatSpan(dealings.waitedOnOthers)}</dd>
        <dt className="text-ink-500 dark:text-ink-400">Others waited on them</dt>
        <dd>
          {formatSpan(dealings.othersWaited)}
          {dealings.stillWaiting > 0 && ` · ${dealings.stillWaiting} still waiting`}
        </dd>
      </dl>
      <PartnerList
        title="Outgoing"
        max={max}
        partners={dealings.reached}
        edgeOf={(partner) => ({ kind: "edge", from: handle, to: partner })}
        onSelect={onSelect}
      />
      <PartnerList
        title="Incoming"
        incoming
        max={max}
        partners={dealings.reachedBy}
        edgeOf={(partner) => ({ kind: "edge", from: partner, to: handle })}
        onSelect={onSelect}
      />
    </section>
  );
}
