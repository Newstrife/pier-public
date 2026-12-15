/**
 * The Map's middle (T-679): `tasks/linkStory.ts` drawn as three columns read left to right, what the center came from,
 * the center, and what it led to, each line to the center saying in words what it is. Narrow (a phone, the side pane)
 * the columns stack and read top to bottom. What is only named comes after, as a row of small chips.
 */

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { LinkNodeDto, LinkPrDto } from "@pier/shared/protocol";

import { STORY_GROUPS, type LinkStory, type StoryGroup, type StoryItem } from "../tasks/linkStory.ts";
import { nodeTitle } from "../tasks/links.ts";
import { CHIP, Icon, TONE } from "./bits.tsx";
import { MUTED, NodeCard, NodeName } from "./LinkNodeCard.tsx";
import { ToneDot, TONE_OF_STATUS } from "./mapBits.tsx";

const SECTION = "mb-1.5 text-[11px] font-semibold tracking-wide text-ink-600 uppercase dark:text-ink-300";
const GHOST = `rounded-lg border border-dashed border-ink-300 px-3 py-2 text-[13px] dark:border-ink-700 ${MUTED}`;

/** What a Task produced, besides the Tasks and Docs that came of it. */
export interface Produced {
  readonly prs: readonly LinkPrDto[];
  /** The first line of its result, when it has one. */
  readonly result: string | null;
}

interface Wire {
  readonly d: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly tone: "plain" | "done" | "waiting";
}

const WIRE_STROKE: Record<Wire["tone"], string> = {
  plain: "stroke-ink-300 dark:stroke-ink-600",
  done: "stroke-emerald-500/80 dark:stroke-emerald-400/70",
  waiting: "stroke-amber-500 dark:stroke-amber-400",
};

/** A needed-first line is green once that Task is done, amber while it is not. */
function wireTone(group: StoryGroup, items: readonly StoryItem[]): Wire["tone"] {
  if (group !== "needs") return "plain";
  return items.every((item) => item.node.kind === "task" && item.node.status === "done") ? "done" : "waiting";
}

function Group({ group, title, line, tone, children }: { readonly group: string; readonly title: string; readonly line: string; readonly tone: Wire["tone"]; readonly children: ReactNode }) {
  return (
    <section aria-label={title} data-map-group={group} data-map-line={line} data-map-tone={tone} className="min-w-0">
      <h3 className={SECTION}>{title}</h3>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

function PrCard({ prs }: { readonly prs: readonly LinkPrDto[] }) {
  return (
    <div className="flex flex-wrap gap-1.5 rounded-lg bg-white px-2.5 py-2 ring-1 ring-ink-200 dark:bg-ink-900 dark:ring-ink-700">
      {prs.map((pr) => {
        const label = `${pr.pr.slice(pr.pr.indexOf("#"))} ${pr.state}${pr.deployed === undefined ? "" : pr.deployed ? " · live" : " · not deployed"}`;
        const tone = pr.state === "merged" ? TONE.emerald : TONE.sea;
        return pr.url === null ? (
          <span key={pr.pr} className={`${CHIP} ${tone}`}>{label}</span>
        ) : (
          <a key={pr.pr} href={pr.url} target="_blank" rel="noreferrer" title={pr.pr} className={`${CHIP} ${tone} hover:underline`}>
            {label}
          </a>
        );
      })}
    </div>
  );
}

/** A mention: its name and, shortened, its title. */
export function MentionChip({ node }: { readonly node: LinkNodeDto }) {
  const title = nodeTitle(node);
  return (
    <span data-link-mention={node.id} className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md bg-white px-1.5 py-0.5 ring-1 ring-ink-200 dark:bg-ink-900 dark:ring-ink-700">
      {node.kind === "task" && <ToneDot tone={TONE_OF_STATUS[node.status]} />}
      <NodeName node={node} />
      {title !== null && <span className={`max-w-48 truncate text-xs ${MUTED}`} title={title}>{title}</span>}
    </span>
  );
}

function Mentions({ group, label, items }: { readonly group: string; readonly label: string; readonly items: readonly StoryItem[] }) {
  if (items.length === 0) return null;
  return (
    <div data-map-mentions-group={group} className="flex flex-wrap items-center gap-1.5 text-[13px]">
      <span className={MUTED}>{label}</span>
      {items.map((item) => <MentionChip key={item.node.id} node={item.node} />)}
    </div>
  );
}

/** Draws the lines from each group on the left to the center, and from the center to each on the right, once side by side. */
function useWires(box: React.RefObject<HTMLDivElement | null>, deps: readonly unknown[]): Wire[] {
  const [wires, setWires] = useState<Wire[]>([]);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const measure = () => {
      const frame = element.getBoundingClientRect();
      const center = element.querySelector("[data-map-center]")?.getBoundingClientRect();
      if (center === undefined) return setWires([]);
      const next: Wire[] = [];
      for (const section of element.querySelectorAll<HTMLElement>("[data-map-group]")) {
        const label = section.dataset.mapLine ?? "";
        // A group with nothing in it (no origin, nothing produced yet) has no line.
        if (label === "") continue;
        const anchor = (section.querySelector("[data-map-anchor]") ?? section.querySelector(":scope > div"))?.getBoundingClientRect();
        if (anchor === undefined) continue;
        const left = anchor.right <= center.left;
        const right = anchor.left >= center.right;
        // Stacked, the columns overlap the center: no lines, the headings say it.
        if (!left && !right) continue;
        const x1 = (left ? anchor.right : center.right) - frame.left;
        const y1 = (left ? anchor.top + anchor.height / 2 : center.top + center.height / 2) - frame.top;
        const x2 = (left ? center.left : anchor.left) - frame.left;
        const y2 = (left ? center.top + center.height / 2 : anchor.top + anchor.height / 2) - frame.top;
        const mid = (x1 + x2) / 2;
        next.push({
          d: `M ${x1} ${y1} C ${mid} ${y1} ${mid} ${y2} ${x2 - 3} ${y2}`,
          label,
          x: mid,
          y: (y1 + y2) / 2,
          tone: (section.dataset.mapTone as Wire["tone"] | undefined) ?? "plain",
        });
      }
      setWires(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the story is what moves the cards.
  }, deps);
  return wires;
}

/** Stacked, the word between the columns where the lines would be. */
const step = (words: string) => (
  <p aria-hidden="true" className={`text-center text-[11px] @4xl:hidden ${MUTED}`}>↓ {words}</p>
);

export function StoryMap({ story, produced, centerKind }: { readonly story: LinkStory; readonly produced: Produced | undefined; readonly centerKind: LinkNodeDto["kind"] }) {
  const box = useRef<HTMLDivElement>(null);
  const wires = useWires(box, [story, produced]);
  const center = story.center;
  if (center === undefined) return null;
  const isTask = centerKind === "task";

  const left: ReactNode[] = [];
  if (story.chain.length > 0) {
    left.push(
      <Group key="chain" group="chain" title={STORY_GROUPS.started.title} line={STORY_GROUPS.started.line} tone="plain">
        {story.chain.map((node, index) => (
          <div key={node.id} className="flex flex-col gap-1">
            {index > 0 && <span className={`pl-3 text-[11px] ${MUTED}`}>↓ made from it</span>}
            <div data-map-anchor={index === story.chain.length - 1 ? "" : undefined}>
              <NodeCard node={node} />
            </div>
          </div>
        ))}
      </Group>,
    );
  }
  for (const { group, items } of story.left) {
    left.push(
      <Group key={group} group={group} title={STORY_GROUPS[group].title} line={STORY_GROUPS[group].line} tone={wireTone(group, items)}>
        {items.map((item) => <NodeCard key={item.node.id} node={item.node} />)}
      </Group>,
    );
  }
  if (left.length === 0 && isTask) {
    left.push(
      <Group key="none" group="none" title="Started by" line="" tone="plain">
        <p className={GHOST}>Made directly, not from a message or a Task.</p>
      </Group>,
    );
  }

  const right: ReactNode[] = [];
  if (isTask) {
    const resultDocs = story.right.find((each) => each.group === "result_names")?.items ?? [];
    const has = (produced?.prs.length ?? 0) > 0 || (produced?.result ?? null) !== null || resultDocs.length > 0;
    right.push(
      <Group key="produced" group="produced" title="Produced" line={has ? "produced" : ""} tone="plain">
        {produced?.result != null && (
          <div data-map-result className="rounded-lg bg-white px-2.5 py-2 ring-1 ring-emerald-600/25 dark:bg-ink-900 dark:ring-emerald-400/25">
            <p className="flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <Icon name="check" className="size-3.5" /> Result
            </p>
            <p className="mt-0.5 line-clamp-3 text-[13px] leading-[1.35] text-ink-800 dark:text-ink-100">{produced.result}</p>
          </div>
        )}
        {produced !== undefined && produced.prs.length > 0 && <PrCard prs={produced.prs} />}
        {resultDocs.map((item) => <NodeCard key={item.node.id} node={item.node} />)}
        {!has && <p className={GHOST}>No pull request or result yet.</p>}
      </Group>,
    );
  }
  for (const { group, items } of story.right) {
    if (isTask && group === "result_names") continue;
    right.push(
      <Group key={group} group={group} title={STORY_GROUPS[group].title} line={STORY_GROUPS[group].line} tone={wireTone(group, items)}>
        {items.map((item) => <NodeCard key={item.node.id} node={item.node} />)}
      </Group>,
    );
  }

  return (
    <div className="@container">
      <div
        ref={box}
        data-map={center.id}
        className="relative grid grid-cols-1 gap-3 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)] @4xl:items-center @4xl:gap-x-20 @4xl:gap-y-0"
      >
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full overflow-visible">
          {wires.map((wire) => (
            <path key={`${wire.d}`} data-map-wire={wire.label} d={wire.d} fill="none" strokeWidth={1.75} className={WIRE_STROKE[wire.tone]} />
          ))}
        </svg>
        {wires.map((wire) =>
          wire.label === "" ? null : (
            <span
              key={`${wire.d} label`}
              aria-hidden="true"
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white px-2 py-px text-[11px] whitespace-nowrap text-ink-600 ring-1 ring-ink-200 dark:bg-ink-950 dark:text-ink-300 dark:ring-ink-700"
              style={{ left: wire.x, top: wire.y }}
            >
              {wire.label}
            </span>
          ),
        )}
        {left.length > 0 && <div data-map-side="left" className="relative flex min-w-0 flex-col gap-4">{left}</div>}
        {left.length === 0 && <div className="@max-4xl:hidden" />}
        <div className="relative flex min-w-0 flex-col gap-3">
          {left.length > 0 && step("this one")}
          <div data-map-center>
            <NodeCard node={center} center />
          </div>
          {right.length > 0 && step("led to")}
        </div>
        {right.length > 0 && <div data-map-side="right" className="relative flex min-w-0 flex-col gap-4">{right}</div>}
      </div>
    </div>
  );
}

export function StoryMentions({ story, centerKind }: { readonly story: LinkStory; readonly centerKind: LinkNodeDto["kind"] }) {
  if (story.names.length === 0 && story.namedBy.length === 0) return null;
  return (
    <div data-map-mentions className="flex flex-col gap-2 border-t border-dashed border-ink-200 pt-3 dark:border-ink-700">
      <Mentions group="names" label={centerKind === "task" ? "Its brief or result names" : "It names"} items={story.names} />
      <Mentions group="named_by" label="Named in" items={story.namedBy} />
    </div>
  );
}
