/** The tab shows quiet, working or attention in increasing order of priority. */

import type { InboxResponse, RunDto, TaskDto } from "@pier/shared/protocol";

import { isDmThreadConversation } from "../routes.ts";

export const STATIC_FAVICON_HREF = "/favicon.svg";

/** This path also appears in the static app icon. The favicon widens the gaps for 16 px tabs. */
export const GATHER_PETALS =
  "M1 2Q1 1 2 1H6A9 9 0 0 1 15 10V14Q15 15 14 15H10A9 9 0 0 1 1 6Z M1 26A9 9 0 0 1 10 17H14Q15 17 15 18V22A9 9 0 0 1 6 31H2Q1 31 1 30Z M17 18Q17 17 18 17H22A9 9 0 0 1 31 26V30Q31 31 30 31H26A9 9 0 0 1 17 22Z";
const TAB_PETALS =
  "M0 0H6A8.5 8.5 0 0 1 14.5 8.5V14.5H8.5A8.5 8.5 0 0 1 0 6Z M0 26A8.5 8.5 0 0 1 8.5 17.5H14.5V23.5A8.5 8.5 0 0 1 6 32H0Z M17.5 17.5H23.5A8.5 8.5 0 0 1 32 26V32H26A8.5 8.5 0 0 1 17.5 23.5Z";

export type BeaconFaviconState = "quiet" | "working" | "attention";

export interface BeaconFaviconInput {
  readonly inbox: InboxResponse | undefined;
  readonly runs: readonly Pick<RunDto, "status">[] | undefined;
  readonly waitingOnMeTasks?: readonly Pick<TaskDto, "status" | "waiting_on">[] | undefined;
}

const TILE_FILL = "#482138";

export const BEACON_FAVICON_COLORS: Readonly<Record<BeaconFaviconState, string>> = {
  quiet: "#8597a0",
  working: "#ca9bff",
  attention: "#ff7781",
};

function hasWaitingOnMeTask(tasks: BeaconFaviconInput["waitingOnMeTasks"]): boolean {
  if (tasks === undefined) return false;
  return tasks.some((task) => task.status === "waiting" && (task.waiting_on === "answer" || task.waiting_on === "approval"));
}

function hasAttentionInInbox(inbox: InboxResponse | undefined): boolean {
  if (inbox === undefined) return false;
  if ((inbox.board?.needs_me ?? 0) > 0 || inbox.board?.needs_me_capped === true) return true;
  if (inbox.threads?.mentioned === true) return true;
  return inbox.entries.some(
    (entry) =>
      (entry.unread > 0 || entry.unread_capped) &&
      (entry.mentioned || entry.conversation.kind === "dm" || isDmThreadConversation(entry.conversation)),
  );
}

/** Resolves the harbour beacon state with `attention` > `working` > `quiet` priority. */
export function deriveBeaconFaviconState(input: BeaconFaviconInput): BeaconFaviconState {
  if (hasAttentionInInbox(input.inbox) || hasWaitingOnMeTask(input.waitingOnMeTasks)) {
    return "attention";
  }
  if (input.runs?.some((run) => run.status !== "idle") === true) {
    return "working";
  }
  return "quiet";
}

/** The ring fits inside the beacon's quadrant, so the petals stay visible even in a 16 px tab. */
export function buildBeaconFaviconSvg(state: BeaconFaviconState): string {
  const color = BEACON_FAVICON_COLORS[state];
  const radius = state === "quiet" ? 4.75 : state === "working" ? 7 : 4.25;
  const ring = state === "attention" ? `<circle cx="24" cy="8" r="7.5" fill="none" stroke="${color}" stroke-width="2"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${TILE_FILL}"/><g transform="translate(4 4) scale(.75)"><path d="${TAB_PETALS}" fill="#ffece3"/>${ring}<circle cx="24" cy="8" r="${radius}" fill="${color}"/></g></svg>`;
}

/** Encodes the dynamic beacon SVG as a CSP-safe `data:image/svg+xml` URL. */
export function beaconFaviconDataUrl(state: BeaconFaviconState): string {
  return `data:image/svg+xml,${encodeURIComponent(buildBeaconFaviconSvg(state))}`;
}

export interface FaviconLinkLike {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

export interface FaviconDocumentLike {
  readonly head?: { appendChild(node: FaviconLinkLike): unknown } | null | undefined;
  querySelector(selectors: string): FaviconLinkLike | null;
  createElement(tagName: "link"): FaviconLinkLike;
}

function appendIconLink(doc: Document | FaviconDocumentLike): FaviconLinkLike | null {
  if (doc.head == null) return null;
  if (typeof Document !== "undefined" && doc instanceof Document) {
    const created = doc.createElement("link");
    created.setAttribute("rel", "icon");
    doc.head.appendChild(created);
    return created;
  }
  const fake = doc as FaviconDocumentLike;
  const created = fake.createElement("link");
  created.setAttribute("rel", "icon");
  fake.head?.appendChild(created);
  return created;
}

function writeFaviconHref(
  doc: Document | FaviconDocumentLike | undefined,
  href: string,
  createIfMissing: boolean,
): void {
  if (doc === undefined) return;
  let link: FaviconLinkLike | null = doc.querySelector('link[rel="icon"]');
  if (link === null) {
    if (!createIfMissing) return;
    link = appendIconLink(doc);
    if (link === null) return;
  }
  if (link.getAttribute("type") !== "image/svg+xml") {
    link.setAttribute("type", "image/svg+xml");
  }
  if (link.getAttribute("href") !== href) {
    link.setAttribute("href", href);
  }
}

/** Updates `<link rel="icon">` to the inline-SVG data URL for `state`. */
export function applyBeaconFavicon(
  doc: Document | FaviconDocumentLike | undefined,
  state: BeaconFaviconState,
): void {
  writeFaviconHref(doc, beaconFaviconDataUrl(state), true);
}

/** Restores `<link rel="icon">` back to the static `/favicon.svg` asset. */
export function restoreStaticFavicon(doc: Document | FaviconDocumentLike | undefined): void {
  writeFaviconHref(doc, STATIC_FAVICON_HREF, false);
}
