/**
 * The Links view (T-591): `GET /api/links` laid out as two outlines around the center, what it came from above and
 * what it led to below. Each node is shown once, under the first node it was found from; any other relation it has
 * to a node already shown is listed with it (`also`), so nothing found is dropped and nothing is drawn twice.
 */

import {
  NAMED_LINK_RELATIONS,
  type LinkAskDto,
  type LinkEdgeDto,
  type LinkNodeDto,
  type LinkRelation,
  type LinksResponse,
  type LinkTaskNodeDto,
} from "@pier/shared/protocol";

export interface LinkItem {
  readonly node: LinkNodeDto;
  /** How it relates to the item it is listed under, as `relationLabel` says it from this item's side. */
  readonly relations: readonly LinkRelation[];
  /** Where that relation is written (`T-576:15`), when it is. */
  readonly at?: string | undefined;
  /** Only names link it to the item above: drawn as such. */
  readonly named: boolean;
  /**
   * Its relations to other nodes shown elsewhere, each edge with one of its two ends only. `incoming` when the edge
   * runs from the other node to this one, as `alsoLabel` says it.
   */
  readonly also: readonly { readonly id: string; readonly relations: readonly LinkRelation[]; readonly incoming: boolean }[];
  readonly children: readonly LinkItem[];
}

export interface LinkOutline {
  readonly center: LinkNodeDto | undefined;
  readonly up: readonly LinkItem[];
  readonly down: readonly LinkItem[];
}

const taskNumberOf = (node: LinkNodeDto): number => (node.kind === "task" ? Number(node.ref.slice(2)) : Number.MAX_SAFE_INTEGER);

/** Tasks by number, then messages and Docs in the order they were found. */
const byKind = (a: LinkNodeDto, b: LinkNodeDto): number => taskNumberOf(a) - taskNumberOf(b);

const onlyNamed = (relations: readonly LinkRelation[]): boolean => relations.length > 0 && relations.every((relation) => NAMED_LINK_RELATIONS.includes(relation));

/** The center, and the nodes above and below it as outlines. */
export function outline(links: LinksResponse): LinkOutline {
  const byId = new Map(links.nodes.map((node) => [node.id, node]));
  const center = byId.get(links.center);
  const placed = new Set<string>([links.center]);
  const parentOf = new Map<string, LinkEdgeDto>();
  // A node's parent is the first edge (nearest first, as the nodes come) that joins it to a node one level nearer.
  for (const node of links.nodes) {
    if (node.side === "center") continue;
    const edge = links.edges.find((each) => {
      const other = node.side === "up" ? (each.from === node.id ? each.to : undefined) : each.to === node.id ? each.from : undefined;
      if (other === undefined) return false;
      const near = byId.get(other);
      return near !== undefined && (near.side === "center" || (near.side === node.side && near.depth < node.depth));
    });
    if (edge !== undefined) parentOf.set(node.id, edge);
  }
  // The edges the outline draws as it nests: any other is listed beside the node as `also`.
  const drawn = new Set(parentOf.values());
  const childrenOf = new Map<string, LinkNodeDto[]>();
  for (const node of links.nodes) {
    const edge = parentOf.get(node.id);
    if (edge === undefined) continue;
    const parent = node.side === "up" ? edge.to : edge.from;
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), node]);
  }
  for (const [parent, children] of childrenOf) childrenOf.set(parent, children.toSorted(byKind));
  // Each edge the nesting does not draw goes with one end: the node it leads to below the center, the node it comes
  // from above it, and for an edge that crosses from below to above (or touches the center), whichever end is not the center.
  const alsoOf = new Map<string, LinkEdgeDto[]>();
  for (const edge of links.edges) {
    if (drawn.has(edge) || !byId.has(edge.from) || !byId.has(edge.to)) continue;
    const owner =
      byId.get(edge.to)?.side === "down" ? edge.to : byId.get(edge.from)?.side === "up" ? edge.from : edge.from === links.center ? edge.to : edge.from;
    if (owner === links.center) continue;
    alsoOf.set(owner, [...(alsoOf.get(owner) ?? []), edge]);
  }

  const item = (node: LinkNodeDto): LinkItem => {
    placed.add(node.id);
    const edge = parentOf.get(node.id);
    const relations = edge?.relations ?? [];
    const also = (alsoOf.get(node.id) ?? []).map((each) =>
      each.to === node.id ? { id: each.from, relations: each.relations, incoming: true } : { id: each.to, relations: each.relations, incoming: false },
    );
    const children = (childrenOf.get(node.id) ?? []).filter((child) => !placed.has(child.id)).map((child) => item(child));
    return { node, relations, ...(edge?.at === undefined ? {} : { at: edge.at }), named: onlyNamed(relations), also, children };
  };
  const side = (which: "up" | "down"): LinkItem[] =>
    (childrenOf.get(links.center) ?? []).filter((node) => node.side === which && !placed.has(node.id)).map((node) => item(node));
  const up = side("up");
  const down = side("down");
  // Whatever no edge places (none should be) is still shown, at the top of its side.
  for (const node of links.nodes) {
    if (placed.has(node.id) || node.side === "center") continue;
    (node.side === "up" ? up : down).push(item(node));
  }
  return { center, up, down };
}

/**
 * How an item relates to the one it is listed under, said from the item: above the center it is what that one came
 * from, below it what that one led to.
 */
export function relationLabel(relation: LinkRelation, side: "up" | "down"): string {
  switch (relation) {
    case "made_from":
      return side === "up" ? "made from" : "made here";
    case "needed_by":
      return side === "up" ? "needed first" : "waits for it";
    case "reports_here":
      return "reports here";
    case "outcome":
      return side === "up" ? "the work it is part of" : "part of it";
    case "named_in_brief":
      return side === "up" ? "named in its brief" : "brief names it";
    case "named_in_result":
      return "named in result";
  }
}

/** A relation listed beside an item, said from the item and followed by the other node's name. */
export function alsoLabel(relation: LinkRelation, incoming: boolean): string {
  switch (relation) {
    case "made_from":
      return incoming ? "made from" : "led to";
    case "needed_by":
      return incoming ? "needs" : "needed by";
    case "reports_here":
      return incoming ? "reports in" : "has reports from";
    case "outcome":
      return incoming ? "part of" : "includes";
    case "named_in_brief":
      return incoming ? "its brief names" : "named in the brief of";
    case "named_in_result":
      return incoming ? "named in the result of" : "its result names";
  }
}

export const relationsLabel = (relations: readonly LinkRelation[], side: "up" | "down"): string =>
  relations.map((relation) => relationLabel(relation, side)).join(" · ");

/** What is shown as a node's name: its reference, or for a thread the message it is under. */
export function nodeLabel(node: LinkNodeDto): string {
  return node.kind === "thread" ? `Thread under ${node.root}` : node.ref;
}

/** A node's second line: a Task's or a Doc's title, a message's first line. */
export function nodeTitle(node: LinkNodeDto): string | null {
  switch (node.kind) {
    case "task":
      return node.title;
    case "doc":
      return node.title;
    case "message":
    case "thread":
      return node.excerpt === "" ? null : `@${node.sender_handle}: ${node.excerpt}`;
  }
}

/** How many nodes the outline shows besides the center. */
export function countItems(items: readonly LinkItem[]): number {
  return items.reduce((total, each) => total + 1 + countItems(each.children), 0);
}

/** Who made the Task, then each one who had it, a change of hands at a time: `alice → bob → carol`. */
export function handsLabel(node: LinkTaskNodeDto): string | null {
  const holders = node.collab?.holders ?? [];
  const chain = [node.created_by, ...holders].map((handle) => (handle === null ? "nobody" : handle));
  const shown = chain.filter((handle, index) => index === 0 || handle !== chain[index - 1]);
  return shown.length < 2 ? null : shown.join(" → ");
}

const ASK_STATE: Record<LinkAskDto["state"], string> = {
  waiting: "waiting",
  answered: "answered",
  approved: "approved",
  declined: "declined",
  moved_on: "moved on",
};

export function askLabel(ask: LinkAskDto): string {
  const ended = ask.by === undefined || ask.by === null || ask.by === ask.to ? "" : ` by ${ask.by}`;
  return `asked ${ask.to}${ask.waiting_on === "approval" ? " for approval" : ""}: ${ASK_STATE[ask.state]}${ended}`;
}

/**
 * A Task's collaboration, each part a phrase: the change of hands, the asks and how they ended, and Codex's reviews
 * by pull request and commit. `short`, for a graph box: the hands, whom it waits on now or how many asks, and how
 * many reviews.
 */
export function collabParts(node: LinkTaskNodeDto, short = false): string[] {
  const collab = node.collab;
  if (collab === undefined) return [];
  const hands = handsLabel(node);
  const lead = hands === null ? [] : [hands];
  if (short) {
    const open = collab.asks.findLast((ask) => ask.state === "waiting");
    const asks = open === undefined ? counted(collab.asks.length, "ask") : [`waits on ${open.to}`];
    return [...lead, ...asks, ...counted(collab.reviews.length, "review")];
  }
  const asks = collab.asks.map(askLabel);
  const reviews = collab.reviews.map((review) => `Codex ${review.kind} review of ${review.pr.slice(review.pr.indexOf("#"))} at ${review.head}: ${review.status}`);
  return [...lead, ...asks, ...reviews];
}

const counted = (count: number, what: string): string[] => (count === 0 ? [] : [`${count} ${what}${count === 1 ? "" : "s"}`]);
