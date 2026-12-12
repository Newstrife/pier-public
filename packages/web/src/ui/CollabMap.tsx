import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CollabEdgeDto, CollabResponse } from "@pier/shared/protocol";

import { compactCount, exactCount } from "../agents/agentDetails.ts";
import { dealingsOf, describeCounts, LABEL_SIZE, labelSize, layout, lineOpacity, MAP_HEIGHT, MAP_SIZE, MAP_WIDTH, ringLabels, totalOf } from "../collab/graph.ts";
import { Icon } from "./bits.tsx";
import { Select } from "./kit.tsx";

export type Selected = { readonly kind: "edge"; readonly from: string; readonly to: string } | { readonly kind: "actor"; readonly handle: string };

export const sameEdge = (selected: Selected | undefined, edge: Pick<CollabEdgeDto, "from" | "to">): boolean =>
  selected?.kind === "edge" && selected.from === edge.from && selected.to === edge.to;

const BLUE = "text-sky-700 dark:text-sky-400";
const TEAL = "text-teal-600 dark:text-teal-400";
const SIGNAL = "text-signal-600 dark:text-signal-400";

/** The names' size for the map as it is drawn now: larger in the SVG's units when the map is drawn small, as on a phone. */
function useLabelSize(svgRef: RefObject<SVGSVGElement | null>): number {
  const [size, setSize] = useState(LABEL_SIZE);
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    const measure = (): void => {
      const { width, height } = svg.getBoundingClientRect();
      setSize(labelSize(width, height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [svgRef]);
  return size;
}

export function CollabMap({
  data,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  readonly data: CollabResponse;
  readonly selected: Selected | undefined;
  readonly hovered: Selected | undefined;
  onSelect(selected: Selected | undefined): void;
  onHover(hovered: Selected | undefined): void;
}) {
  const { nodes, paths } = useMemo(() => layout(data.actors, data.edges), [data]);
  // Keep a chosen direction visible when the pointer crosses other paths on its way to the details.
  const focus = selected?.kind === "edge" ? selected : hovered ?? selected;
  const actor = focus?.kind === "actor" ? focus.handle : undefined;
  const line = focus === undefined ? paths[0] : paths.find(({ edge }) => sameEdge(focus, edge));
  const priority = actor !== undefined ? [actor] : line ? [line.edge.from, line.edge.to] : [];
  const svgRef = useRef<SVGSVGElement>(null);
  const size = useLabelSize(svgRef);
  const labels = ringLabels(nodes, priority, size);
  const center = MAP_SIZE / 2;
  const person = nodes.find((node) => node.actor.handle === actor);
  const sent = person && exactCount(totalOf(dealingsOf(person.actor.handle, data.edges).out));
  const options = useMemo(() => [
    { value: null, label: "Everyone" },
    ...data.actors.map(({ handle }) => ({ value: handle, label: `@${handle}` })),
  ], [data]);
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-ink-200 bg-white shadow-xs lg:sticky lg:top-3 dark:border-ink-800 dark:bg-ink-950">
      <div className="flex items-center justify-between gap-2 px-3 pt-3 sm:px-4">
        <h2 className="flex items-baseline gap-2 text-sm font-semibold">
          Network <span className="text-xs font-normal text-ink-500 dark:text-ink-400">{nodes.length} participants</span>
        </h2>
        <Select<string | null>
          label="Focus on a participant"
          value={selected?.kind === "actor" ? selected.handle : null}
          options={options}
          onChange={(handle) => onSelect(handle === null ? undefined : { kind: "actor", handle })}
          className="max-w-[45%] border-ink-200 px-2 py-1 text-xs font-medium dark:border-ink-700"
        />
      </div>
      <svg
        ref={svgRef}
        viewBox={`${center - MAP_WIDTH / 2} -12 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        role="img"
        aria-label={`Who reached whom. ${paths.length} connections between ${nodes.length} participants. Use the list or participant picker to inspect them.`}
        className="mx-auto block max-h-[60dvh] w-full max-w-[680px] touch-manipulation select-none"
      >
        <g fill="none" className="stroke-ink-100 dark:stroke-ink-800">
          {[60, 120, 180].map((radius) => (
            <circle key={radius} cx={center} cy={center} r={radius} strokeDasharray={radius === 180 ? "4 6" : "2 6"} strokeWidth={1.5} />
          ))}
        </g>
        {paths.toReversed().map(({ edge, total, d, width, head }) => {
          const highlight = line?.edge === edge;
          const outgoing = actor === edge.from;
          const related = outgoing || actor === edge.to;
          const base = lineOpacity(total, paths[0]?.total ?? 1, paths.length);
          const tone = highlight ? SIGNAL : related && !outgoing ? TEAL : BLUE;
          const opacity = highlight || related ? 1 : focus ? Math.min(0.07, base / 4) : base;
          const target: Selected = { kind: "edge", from: edge.from, to: edge.to };
          return (
            <g
              key={`${edge.from} ${edge.to}`}
              data-collab-edge={`${edge.from}>${edge.to}`}
              className={`cursor-pointer ${tone}`}
              opacity={opacity}
              onClick={() => onSelect(target)}
              onPointerEnter={(event) => { if (event.pointerType !== "touch") onHover(target); }}
              onPointerLeave={() => onHover(undefined)}
            >
              <title>{`@${edge.from} → @${edge.to} · ${describeCounts(edge)}`}</title>
              <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(10, width + 5)} />
              <path d={d} fill="none" stroke="currentColor" strokeWidth={highlight || related ? Math.max(2.5, width) : width} />
              <polygon points={head} fill="currentColor" />
            </g>
          );
        })}
        {/* Paint the focused arrow above crossings without moving its pointer target. */}
        {line && (
          <g pointerEvents="none" className={SIGNAL}>
            <path d={line.d} fill="none" stroke="currentColor" strokeWidth={Math.max(2.5, line.width)} />
            <polygon points={line.head} fill="currentColor" />
            {focus && line.fitsCount && (
              <text x={line.labelX} y={line.labelY} textAnchor="middle" dominantBaseline="central" className="fill-current stroke-white text-[18px] font-semibold dark:stroke-ink-950" paintOrder="stroke" strokeWidth={5}>
                {line.total}
              </text>
            )}
          </g>
        )}
        {nodes.map(({ actor: { handle, kind }, x, y, r, received }) => {
          const label = labels.get(handle);
          const lit = priority.includes(handle);
          const target: Selected = { kind: "actor", handle };
          const count = compactCount(received);
          return (
            <g
              key={handle}
              data-collab-actor={handle}
              className="cursor-pointer"
              onClick={() => onSelect(target)}
              onPointerEnter={(event) => { if (event.pointerType !== "touch") onHover(target); }}
              onPointerLeave={() => onHover(undefined)}
              textAnchor="middle"
            >
              <title>{`@${handle} was reached ${exactCount(received)} ${received === 1 ? "time" : "times"}.`}</title>
              {lit && <circle cx={x} cy={y} r={r + 4} fill="none" strokeWidth={2.5} className="stroke-signal-500 dark:stroke-signal-400" />}
              <circle
                cx={x} cy={y} r={r}
                className={kind === "human"
                  ? "fill-amber-100 stroke-amber-600 dark:fill-amber-950 dark:stroke-amber-400"
                  : "fill-sky-50 stroke-sky-700 dark:fill-sky-950 dark:stroke-sky-400"}
                strokeWidth={2}
              />
              {r >= 12 && (
                <text x={x} y={y} dominantBaseline="central" pointerEvents="none" fontSize={Math.min(18, 3 * r / count.length)} className="fill-ink-900 font-semibold tabular-nums dark:fill-ink-50">
                  {count}
                </text>
              )}
              {label && (
                <text x={label.x} y={label.y} dominantBaseline="central" fontSize={size} className={`font-mono ${lit ? "fill-signal-700 font-semibold dark:fill-signal-300" : "fill-ink-700 dark:fill-ink-200"}`}>
                  {label.text}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="border-t border-ink-100 px-3 py-3 text-xs text-ink-600 sm:px-4 dark:border-ink-800 dark:text-ink-300">
        {line ? (
          <button type="button" onClick={() => onSelect({ kind: "edge", from: line.edge.from, to: line.edge.to })}
            className="flex w-full items-center gap-2 text-left">
            <span className={`shrink-0 font-medium ${SIGNAL}`}>{focus ? "Connection" : "Busiest"}</span>
            <span className="min-w-0 flex-1 wrap-anywhere text-sm font-semibold text-ink-900 dark:text-ink-100">@{line.edge.from} → @{line.edge.to}</span>
            <span className="text-sm font-semibold tabular-nums">{exactCount(totalOf(line.edge))}</span>
            <Icon name="next" />
          </button>
        ) : person && (
          <div className="flex flex-wrap items-center gap-x-3">
            <span className="min-w-0 truncate text-sm font-semibold">@{actor}</span>
            <span className={BLUE}>Outgoing · {sent}</span>
            <span className={TEAL}>Incoming · {exactCount(person.received)}</span>
          </div>
        )}
        <p className="mt-1">Larger circles received more. Thicker arrows show more interactions.</p>
      </figcaption>
    </figure>
  );
}
