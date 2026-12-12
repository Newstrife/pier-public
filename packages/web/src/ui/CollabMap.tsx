import { useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CollabActorDto, CollabResponse } from "@pier/shared/protocol";

import { compactCount, exactCount, runtimeName } from "../agents/agentDetails.ts";
import { describeCounts, totalOf } from "../collab/graph.ts";
import { layout } from "../collab/layout.ts";
import { ageOf, direction, duration, sameEdge, visibleNetwork, type Network, type Selected } from "../collab/network.ts";
import { Avatar, Icon } from "./bits.tsx";
import { Select } from "./kit.tsx";

const VIOLET = "text-working dark:text-purple-300";
export const TEAL = "text-teal-700 dark:text-teal-300";
export const RED = "text-signal-700 dark:text-signal-300";
const PAPER = "bg-white dark:bg-ink-950";
const MUTED = "text-xs text-ink-500 dark:text-ink-300";

const count = (n: number, all: number) => n === all ? exactCount(n) : `${n} of ${exactCount(all)}`;

export interface Participant extends CollabActorDto {
  readonly seed?: string | null | undefined;
  readonly runtime?: string | null | undefined;
}

export function CollabMap({
  data, net, people, selected, hovered, onSelect, onHover,
}: {
  readonly data: CollabResponse;
  readonly net: Network;
  readonly people: ReadonlyMap<string, Participant>;
  readonly selected: Selected | undefined;
  readonly hovered: Selected | undefined;
  onSelect(selected: Selected | undefined): void;
  onHover(hovered: Selected | undefined): void;
}) {
  const drawing = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(350);
  useLayoutEffect(() => {
    const chart = drawing.current;
    if (!chart) return;
    const measure = () => setWidth(chart.clientWidth || 350);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(chart);
    return () => observer.disconnect();
  }, []);
  const compact = width < 580;
  const view = useMemo(() => visibleNetwork(data, net, selected, compact), [data, net, selected, compact]);
  const { nodes, paths, height, center } = useMemo(() => layout(view, net, width, compact), [view, net, width, compact]);
  const { main, back } = view;
  const options = useMemo(() => [
    { value: null, label: "Everyone" },
    ...data.actors.map(({ handle }) => ({ value: handle, label: `@${handle}` })),
  ], [data]);
  const focus = hovered?.kind === "edge" && !paths.some(({ edge }) => sameEdge(hovered, edge)) ? undefined : hovered;
  const response = main?.replies ? main : back;
  return (
    <figure className="min-w-0 p-2 pt-3 @min-[880px]:sticky @min-[880px]:top-0">
      <div className="mb-4 flex items-center justify-between gap-2 px-1 sm:px-2">
        <h2 className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold sm:text-sm">
          {count(nodes.length, data.actors.length)} participants
          <span className={`font-normal ${MUTED}`}>{count(paths.length, data.edges.length)} {data.edges.length === 1 ? "connection" : "connections"} shown</span>
        </h2>
        <Select<string | null>
          label="Focus on a participant"
          value={selected?.kind === "actor" ? selected.handle : null}
          options={options}
          onChange={(handle) => onSelect(handle === null ? undefined : { kind: "actor", handle })}
          className="max-w-[45%] shrink-0 border-ink-200 px-2 py-1 text-xs font-medium dark:border-ink-700"
        />
      </div>
      <div ref={drawing} className="relative mx-auto w-full max-w-[750px] touch-manipulation select-none" style={{ height }}>
        <svg width="100%" height={height} role="img" aria-label="Thicker arrows show more interactions. Select a participant or use the list to inspect any direction.">
          {paths.toReversed().map(({ edge, width: weight, d, tip, central }) => {
            const target = direction(edge);
            const lit = focus?.kind === "actor" ? edge.from === focus.handle || edge.to === focus.handle : sameEdge(focus, edge);
            const color = edge.ask_open ? "text-signal-500 dark:text-signal-400"
              : central || lit ? VIOLET : "text-[#cebbdc] dark:text-purple-400/55";
            const size = Math.min(compact ? 9 : 13, 6 + weight);
            return (
              <g key={`${edge.from} ${edge.to}`} data-collab-edge={`${edge.from}>${edge.to}`}
                className={`cursor-pointer ${color}`} opacity={focus && !lit ? 0.22 : 1}
                onClick={() => onSelect(target)}
                onPointerEnter={(e) => { if (e.pointerType !== "touch") onHover(target); }}
                onPointerLeave={() => onHover(undefined)}>
                <title>{`@${edge.from} → @${edge.to} · ${describeCounts(edge)}`}</title>
                <path d={d} stroke="transparent" strokeWidth={16} fill="none" />
                <path d={d} stroke="currentColor" strokeWidth={lit ? Math.max(3, weight) : weight} fill="none" />
                <path transform={tip} d={`M2 0 L${-size} ${-size * 0.56} L${-size} ${size * 0.56}Z`} fill="currentColor" />
              </g>
            );
          })}
        </svg>
        {paths.map(({ edge, central, middle }) => central && (
          <button key={edge.from} type="button" onClick={() => onSelect(direction(edge))}
            aria-label={`@${edge.from} → @${edge.to} · ${exactCount(totalOf(edge))}`}
            className={`absolute -translate-x-1/2 -translate-y-1/2 rounded px-1 font-bold tabular-nums ${PAPER} ${edge.ask_open ? RED : VIOLET} ${compact ? "text-base" : "text-xl"}`}
            style={{ left: width / 2, top: middle.y + (edge === main ? -1 : 1) * (compact ? 14 : 20) }}>
            {compactCount(totalOf(edge))}
          </button>
        ))}
        {response?.replies && (
          <button type="button" onClick={() => onSelect(direction(response))}
            title={`@${response.to} replied to @${response.from}.`}
            aria-label={`@${response.to} replied to @${response.from} ${exactCount(response.replies.count)} ${response.replies.count === 1 ? "time" : "times"}. The median response time was ${duration(response.replies.median_ms)}. Open this direction.`}
            className={`absolute left-1/2 -translate-1/2 whitespace-nowrap rounded text-xs font-semibold ${PAPER} ${TEAL}`}
            style={{ top: center }}>
            <span className="flex items-center justify-center gap-1">
              <Icon name="backlink" className={`size-3.5 ${response === back ? "-scale-x-100" : ""}`} />
              {compactCount(response.replies.count)} {response.replies.count === 1 ? "reply" : "replies"}
            </span>
            {duration(response.replies.median_ms)} median
          </button>
        )}
        {nodes.map(({ handle, x, y, radius, labelWidth }, index) => {
          const actor = people.get(handle)!;
          const target: Selected = { kind: "actor", handle };
          const wait = net.waits.get(handle);
          const age = wait && ageOf(wait, data.until);
          const runtime = actor.runtime === "claude" ? "Claude" : actor.runtime === "antigravity" ? "Gemini"
            : actor.runtime ? runtimeName(actor.runtime) : actor.kind === "human" ? "Human" : "Agent";
          const active = selected?.kind === "actor" && selected.handle === handle;
          return (
            <button type="button" key={handle} data-collab-actor={handle} aria-label={`Focus on @${handle}`} aria-pressed={active}
              title={`@${handle} · ${runtime}${wait ? ` · ${wait.count} waiting` : ""}${age ? ` · oldest ${age}` : ""}`}
              className="group absolute flex -translate-x-1/2 flex-col items-center rounded-md"
              style={{ left: x, top: y - radius, width: labelWidth }}
              onClick={() => onSelect(target)}
              onPointerEnter={(e) => { if (e.pointerType !== "touch") onHover(target); }}
              onPointerLeave={() => onHover(undefined)}>
              <span className={`${actor.kind === "human" ? "rounded-full" : "rounded-xl"} ${PAPER} ${wait ? "outline-2 outline-offset-2 outline-signal-500 dark:outline-signal-400" : ""}`}>
                <Avatar handle={handle} agent={actor.kind === "agent"} seed={actor.seed} size={radius === 24 ? "medium" : radius === 18 ? "normal" : "small"} />
              </span>
              <span className={`mt-1 block max-w-full truncate px-0.5 font-semibold group-hover:underline ${PAPER} ${active ? VIOLET : ""} ${index < 2 ? "text-sm" : "text-xs"}`}>@{handle}</span>
              <span className={`max-w-full truncate px-0.5 ${PAPER} ${MUTED}`}>{runtime}</span>
              {wait && (
                <span className={`flex max-w-full items-center gap-0.5 rounded text-xs font-semibold ${PAPER} ${RED}`}>
                  <Icon name="clock" className="size-3" />
                  <span className="truncate">{wait.count}{age && ` · ${age}`}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <figcaption>
        <div className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pb-3 sm:gap-x-6 ${MUTED}`}>
          <span className="flex items-center gap-1"><Icon name="send" className={`size-4 rotate-90 ${VIOLET}`} />Interactions</span>
          <span className="flex items-center gap-1"><Icon name="clock" className={`size-4 ${RED}`} />Waiting · oldest</span>
          <span className="flex items-center gap-1"><Icon name="backlink" className={`size-4 ${TEAL}`} />Replies</span>
        </div>
        {main && (
          <button type="button" onClick={() => onSelect(direction(main))}
            className="flex w-full items-center gap-2 border-t border-ink-100 px-1 pt-3 pb-1 text-left text-xs sm:px-2 sm:text-sm dark:border-ink-800">
            <span className={`shrink-0 text-xs font-semibold ${VIOLET}`}>{selected ? "Connection" : "Busiest pair"}</span>
            <b className="min-w-0 wrap-anywhere">@{main.from} {back ? "&" : "→"} @{main.to}</b>
            <span className="ml-auto text-right font-semibold">{exactCount(net.pairTotal(main))} {net.pairTotal(main) === 1 ? "interaction" : "interactions"}</span>
            <Icon name="next" />
          </button>
        )}
      </figcaption>
    </figure>
  );
}
