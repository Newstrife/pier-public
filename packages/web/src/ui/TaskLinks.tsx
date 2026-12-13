/**
 * The Links view (T-591): a Task's or a thread's place in the work, from `GET /api/links`, as a layered graph
 * (`tasks/linkLayout.ts`: what the center came from in rows above it, what it led to in rows below) or as an outline
 * (`tasks/links.ts`, which also lists every relation in words). The reader's choice is remembered on the device. A solid rule is a relation
 * Pier records; a dashed one is only a name written in a brief or a result. Each item opens what it is; ◎ on a
 * Task puts that Task at the center.
 */

import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { LINKS_MAX_DEPTH, LINKS_MAX_NODES, parseRef, type LinkNodeDto, type LinksResponse, type LinkTaskNodeDto } from "@pier/shared/protocol";

import { ApiError } from "../api/client.ts";
import { hashForTaskView } from "../routes.ts";
import { hashForDoc, hashForDocLinks, hashForRef, hashForTarget, withMessage } from "../routeHash.ts";
import { alsoLabel, collabParts, countItems, nodeLabel, nodeTitle, outline, relationsLabel, type LinkItem } from "../tasks/links.ts";
import { CHIP, Icon, LINK, PAGE_NOTICE, REF, TONE } from "./bits.tsx";
import { layoutLinks } from "../tasks/linkLayout.ts";
import { Segmented } from "./Segmented.tsx";
import { messageOf, useCompactViewport, useSession } from "./session.ts";
import { TASK_STATUS_TONE } from "./TaskPanel.tsx";
import { PlaceLink, TaskLink } from "./TaskLink.tsx";

const MUTED = "text-ink-500 dark:text-ink-400";
const SECTION = "text-xs font-semibold tracking-wide text-ink-600 uppercase dark:text-ink-300";

export const linksKey = (center: string) => ["links", center] as const;

/** Where a message reference opens: as the page links it, or its conversation at that message. */
function messageHash(ref: string, conversationTarget: string, seq: number, me: string): string {
  const parsed = parseRef(ref);
  return (parsed === undefined ? undefined : hashForRef(parsed, me)) ?? withMessage(hashForTarget(conversationTarget), seq);
}

function RefLink({ text, me }: { readonly text: string; readonly me: string }) {
  const parsed = parseRef(text);
  const href = parsed === undefined ? undefined : hashForRef(parsed, me);
  if (href === undefined) return <span className="font-mono">{text}</span>;
  return (
    <PlaceLink href={href} className={`font-mono ${LINK}`}>
      {text}
    </PlaceLink>
  );
}

const statusText = (status: LinkTaskNodeDto["status"]): string => status.replace("_", " ");

/** One node: in the outline with all it says, or (`compact`) as a box of the graph, its name, status and title. */
function NodeCard({ node, center = false, compact = false }: { readonly node: LinkNodeDto; readonly center?: boolean; readonly compact?: boolean }) {
  const { me } = useSession();
  // A phone's graph box has room for the name, the status and ◎ only; the outline lists the pull requests.
  const narrow = useCompactViewport();
  const title = nodeTitle(node);
  const surface = center
    ? "bg-white ring-1 ring-ink-300 shadow-sm dark:bg-ink-900 dark:ring-ink-600"
    : compact
      ? "bg-white ring-1 ring-ink-200 dark:bg-ink-900 dark:ring-ink-700"
      : "bg-ink-50/70 ring-1 ring-ink-200/80 dark:bg-ink-900/60 dark:ring-ink-800";
  return (
    <div data-link-node={node.id} className={`min-w-0 rounded-lg ${compact ? "h-full overflow-hidden px-2 py-1.5" : "px-3 py-2"} ${surface}`}>
      <div className={`flex min-w-0 items-center gap-1.5 ${compact ? "flex-nowrap" : "flex-wrap"}`}>
        <Icon name={node.kind === "task" ? "task" : node.kind === "doc" ? "docs" : node.kind === "thread" ? "thread" : "hash"} className={`size-3.5 shrink-0 ${MUTED}`} />
        {node.kind === "task" ? (
          node.title === null ? (
            <span className={REF} title="You cannot see this Task">{node.ref}</span>
          ) : (
            <TaskLink taskRef={node.ref} className={`${REF} hover:border-ink-500`} />
          )
        ) : node.kind === "doc" ? (
          <PlaceLink href={hashForDoc(node.ref)} className={`${REF} hover:border-ink-500`}>
            {node.ref}
          </PlaceLink>
        ) : (
          <PlaceLink
            href={messageHash(node.kind === "thread" ? node.root : node.ref, node.conversation_target, node.seq, me.handle)}
            className={`truncate font-mono text-xs ${LINK}`}
          >
            {nodeLabel(node)}
          </PlaceLink>
        )}
        {node.kind === "task" && (
          // In a graph box the status gives way (shortened) before ◎ would be pushed out of it.
          <span className={`${CHIP} whitespace-nowrap ${compact ? "min-w-0 shrink truncate" : "shrink-0"} ${TASK_STATUS_TONE[node.status]}`}>
            <span className={compact ? "truncate" : undefined}>{statusText(node.status)}</span>
          </span>
        )}
        {node.kind === "task" && node.assignee !== null && !compact && <span className={`text-xs ${MUTED}`}>@{node.assignee}</span>}
        {node.kind === "task" && compact && !narrow && node.prs.length > 0 && (
          <span className={`${CHIP} min-w-0 shrink truncate whitespace-nowrap ${TONE.emerald}`} title={node.prs.map((pr) => `${pr.pr} ${pr.state}${pr.deployed === undefined ? "" : pr.deployed ? ", on this server" : ", not in this build"}`).join(", ")}>
            {node.prs.length} PR
          </span>
        )}
        {((node.kind === "task" && node.title !== null) || node.kind === "doc") && !center && (
          <a
            href={node.kind === "doc" ? hashForDocLinks(node.ref) : hashForTaskView(node.ref, "links")}
            aria-label={`Center the links on ${node.ref}`}
            title={`Center on ${node.ref}`}
            data-link-center={node.ref}
            className={`ml-auto shrink-0 rounded px-1 text-sm leading-5 ${MUTED} hover:bg-ink-100 hover:text-ink-800 dark:hover:bg-ink-800 dark:hover:text-ink-100`}
          >
            ◎
          </a>
        )}
      </div>
      {title !== null && (
        <p title={compact ? title : undefined} className={`mt-0.5 line-clamp-2 text-ink-800 dark:text-ink-100 ${compact ? "text-xs leading-4" : "text-sm"}`}>
          {title}
        </p>
      )}
      {!compact && node.kind === "task" && (node.prs.length > 0 || node.reports.length > 0) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {node.prs.map((pr) =>
            pr.url === null ? (
              <span key={pr.pr} className={`${CHIP} ${TONE.neutral}`}>{pr.pr}</span>
            ) : (
              <a key={pr.pr} href={pr.url} target="_blank" rel="noreferrer" className={`${CHIP} ${pr.state === "merged" ? TONE.emerald : TONE.sea}`}>
                {pr.pr.slice(pr.pr.indexOf("#"))} {pr.state}
                {pr.deployed === undefined ? "" : pr.deployed ? " · on this server" : " · not in this build"}
              </a>
            ),
          )}
          {node.reports.map((report) => (
            <span key={report.kind} className={MUTED}>
              {report.kind === "result" ? "result" : report.kind === "waiting" ? "asked" : "announced"} in <RefLink text={report.ref} me={me.handle} />
            </span>
          ))}
        </div>
      )}
      {node.kind === "task" && <CollabLine node={node} compact={compact} />}
    </div>
  );
}

/** How the Task was worked on, one line; it opens the Task's flow, where each step is told in full. */
function CollabLine({ node, compact }: { readonly node: LinkTaskNodeDto; readonly compact: boolean }) {
  const parts = collabParts(node, compact);
  if (parts.length === 0) return null;
  const full = collabParts(node).join(" · ");
  return (
    <a
      href={hashForTaskView(node.ref, "flow")}
      data-link-collab={node.ref}
      title={`${full}\nOpen the flow of ${node.ref}`}
      className={`mt-0.5 block hover:text-ink-800 hover:underline dark:hover:text-ink-100 ${MUTED} ${compact ? "truncate text-[11px] leading-4" : "text-xs"}`}
    >
      {parts.join(" · ")}
    </a>
  );
}

function Outline({ items, side }: { readonly items: readonly LinkItem[]; readonly side: "up" | "down" }) {
  const { me } = useSession();
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li
          key={item.node.id}
          data-link-item={item.node.id}
          data-link-named={item.named ? "true" : undefined}
          className={`ml-1.5 border-l-2 pl-3 ${item.named ? "border-dashed border-ink-300 dark:border-ink-600" : "border-solid border-ink-300 dark:border-ink-600"}`}
        >
          <p className={`mb-1 text-xs ${MUTED}`}>
            {relationsLabel(item.relations, side)}
            {item.at !== undefined && (
              <>
                {" · "}
                <RefLink text={item.at} me={me.handle} />
              </>
            )}
          </p>
          <NodeCard node={item.node} />
          {item.also.length > 0 && (
            <p className={`mt-1 text-xs ${MUTED}`}>
              also{" "}
              {item.also.map((each, index) => (
                <span key={each.id}>
                  {index > 0 && ", "}
                  {each.relations.map((relation) => alsoLabel(relation, each.incoming)).join(" · ")} <RefLink text={each.id} me={me.handle} />
                </span>
              ))}
            </p>
          )}
          {item.children.length > 0 && (
            <div className="mt-2">
              <Outline items={item.children} side={side} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

// Room for the name and status, two lines of title, and the line on how it was worked on.
const GRAPH_SIZE = { nodeWidth: 184, nodeHeight: 80, gapX: 20, gapY: 56 } as const;
const GRAPH_SIZE_COMPACT = { nodeWidth: 148, nodeHeight: 80, gapX: 12, gapY: 48 } as const;

/** The same links as a layered graph: rows above the center for what it came from, below for what it led to. */
function LinksGraph({ links }: { readonly links: LinksResponse }) {
  const compact = useCompactViewport();
  const size = compact ? GRAPH_SIZE_COMPACT : GRAPH_SIZE;
  const layout = useMemo(() => layoutLinks(links, size), [links, size]);
  const scroller = useRef<HTMLDivElement>(null);
  // Wider than the screen, it opens with the center in view.
  const middle = layout.nodes.find((placed) => placed.node.side === "center");
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || middle === undefined) return;
    element.scrollLeft = Math.max(0, middle.x + size.nodeWidth / 2 - element.clientWidth / 2);
  }, [middle, size.nodeWidth]);
  return (
    <div ref={scroller} data-links-graph className="overflow-x-auto pb-2">
      <div className="relative mx-auto" style={{ width: layout.width, height: layout.height }}>
        <svg aria-hidden="true" className="absolute inset-0 overflow-visible text-ink-400 dark:text-ink-500" width={layout.width} height={layout.height}>
          <defs>
            <marker id="link-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" />
            </marker>
          </defs>
          {layout.edges.map((edge) => (
            <path
              key={`${edge.from}\n${edge.to}`}
              data-link-edge={`${edge.from} ${edge.to}`}
              d={edge.path}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeDasharray={edge.named ? "5 4" : undefined}
              markerEnd="url(#link-arrow)"
            >
              <title>{`${edge.from} → ${edge.to}: ${relationsLabel(edge.relations, "down")}`}</title>
            </path>
          ))}
        </svg>
        {layout.nodes.map((placed) => (
          <div
            key={placed.node.id}
            className="absolute"
            style={{ left: placed.x, top: placed.y, width: size.nodeWidth, height: size.nodeHeight }}
          >
            <NodeCard node={placed.node} center={placed.node.side === "center"} compact />
          </div>
        ))}
      </div>
    </div>
  );
}

type LinksShape = "graph" | "outline";
const SHAPE_KEY = "pier.links.shape";

function readShape(): LinksShape {
  try {
    return globalThis.localStorage?.getItem(SHAPE_KEY) === "outline" ? "outline" : "graph";
  } catch {
    return "graph";
  }
}

/** The links around `center`: a Task (`T-42`), a Doc (`D-12`) or a thread (`<conversation id>:<seq>`). */
export function TaskLinks({ center, name }: { readonly center: string; readonly name?: string | undefined }) {
  const { api } = useSession();
  const links = useQuery({ queryKey: linksKey(center), queryFn: () => api.links(center), refetchInterval: 60_000 });
  const [shape, setShape] = useState<LinksShape>(readShape);
  const choose = (next: LinksShape): void => {
    setShape(next);
    try {
      globalThis.localStorage?.setItem(SHAPE_KEY, next);
    } catch {
      // Remembered for this view only.
    }
  };
  const shown = name ?? center;
  if (links.error !== null) {
    const missing = links.error instanceof ApiError && (links.error.code === "TASK_NOT_FOUND" || links.error.code === "DOC_NOT_FOUND" || links.error.code === "CONVERSATION_NOT_FOUND");
    return (
      <p role="alert" className={PAGE_NOTICE}>
        {missing ? `There is no ${shown}, or you cannot see it.` : messageOf(links.error)}
      </p>
    );
  }
  if (links.data === undefined) return <p className={PAGE_NOTICE}>Loading…</p>;
  const { center: middle, up, down } = outline(links.data);
  const empty = up.length === 0 && down.length === 0;
  return (
    <div data-links={center} className="min-h-0 flex-1 overflow-y-auto">
      <div className={`mx-auto flex flex-col gap-4 px-4 py-4 ${shape === "graph" ? "max-w-6xl" : "max-w-3xl"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={`text-xs ${MUTED}`}>
            Solid: recorded by Pier. Dashed: only named in a brief or a result. ◎ centers a Task or a Doc.
          </p>
          {!empty && (
            <Segmented label="Show the links as" options={["graph", "outline"]} labels={{ graph: "Graph", outline: "Outline" }} value={shape} onChange={choose} />
          )}
        </div>
        {shape === "graph" && !empty && <LinksGraph links={links.data} />}
        {shape === "outline" && up.length > 0 && (
          <section aria-label="Came from" className="flex flex-col gap-2">
            <h3 className={SECTION}>Came from</h3>
            <Outline items={up} side="up" />
          </section>
        )}
        {(shape === "outline" || empty) && middle !== undefined && <NodeCard node={middle} center />}
        {shape === "outline" && down.length > 0 && (
          <section aria-label="Led to" className="flex flex-col gap-2">
            <h3 className={SECTION}>Led to · {countItems(down)}</h3>
            <Outline items={down} side="down" />
          </section>
        )}
        {empty && (
          <p className={`text-sm ${MUTED}`}>
            {middle?.kind === "doc"
              ? "Nothing links here yet: no Task is labelled outcome=" + middle.ref + ", made from its discussion, or names it in a brief."
              : "Nothing links here yet: no message it came from is recorded, and no Task was made from it, needs it or names it in a brief."}
          </p>
        )}
        {links.data.truncated && (
          <p className={`text-xs ${MUTED}`}>
            Some links are left out: this view goes {LINKS_MAX_DEPTH} Tasks away and shows at most {LINKS_MAX_NODES} items. Center a Task further out to see on.
          </p>
        )}
      </div>
    </div>
  );
}
