/**
 * The owner's own order of the sidebar's Pinned, Channels and Direct messages sections (T-421). The server keeps a
 * place per row (`sidebar_position`, see `@pier/shared/protocol` sidebar.ts); this module orders rows by it, works
 * out where a dragged or stepped row lands, and sends each new order, showing it until the server has it.
 */

import type { SidebarSection } from "@pier/shared/protocol";

export type SidebarPlace = number | null | undefined;

export const SIDEBAR_SECTION_TITLES: Readonly<Record<SidebarSection, string>> = {
  pinned: "Pinned",
  channels: "Channels",
  dms: "Direct messages",
};

const isPlaced = (place: SidebarPlace): place is number => typeof place === "number" && Number.isFinite(place);
const isPinTime = (value: string | null | undefined): boolean => typeof value === "string" && value !== "";

/** Placed rows first, by place. Two unplaced rows compare equal, so the section's default order decides between them. */
export function compareSidebarPlaces(a: SidebarPlace, b: SidebarPlace): number {
  if (isPlaced(a) && isPlaced(b)) return a - b;
  if (isPlaced(a)) return -1;
  if (isPlaced(b)) return 1;
  return 0;
}

/** Rows in the owner's order: placed ones by place, then the others in the order they came (the section's default). */
export function inSidebarOrder<T extends { readonly sidebar_position?: SidebarPlace }>(rows: readonly T[]): readonly T[] {
  if (!rows.some((row) => isPlaced(row.sidebar_position))) return rows;
  return rows.toSorted((a, b) => compareSidebarPlaces(a.sidebar_position, b.sidebar_position));
}

/** A row as pinning or unpinning leaves it: one that changes section loses its place, as the server clears it. */
export function withPinnedAt<
  T extends { readonly pinned_at?: string | null | undefined; readonly sidebar_position?: SidebarPlace },
>(row: T, pinnedAt: string | null): T {
  return isPinTime(row.pinned_at) === isPinTime(pinnedAt)
    ? { ...row, pinned_at: pinnedAt }
    : { ...row, pinned_at: pinnedAt, sidebar_position: null };
}

/** `keys` with `key` moved to `index` of the result; the same array when that changes nothing. */
export function moveKey(keys: readonly string[], key: string, index: number): readonly string[] {
  const from = keys.indexOf(key);
  if (from === -1) return keys;
  const to = Math.max(0, Math.min(index, keys.length - 1));
  if (to === from) return keys;
  const rest = keys.filter((other) => other !== key);
  return [...rest.slice(0, to), key, ...rest.slice(to)];
}

/** `keys` with `key` one step up (-1) or down (1); undefined at either end. */
export function stepKey(keys: readonly string[], key: string, delta: -1 | 1): readonly string[] | undefined {
  const from = keys.indexOf(key);
  if (from === -1) return undefined;
  const moved = moveKey(keys, key, from + delta);
  return moved === keys ? undefined : moved;
}

/**
 * Where a dragged row lands among the others: how many of the other rows' middles (top to bottom, in the same
 * coordinates as `y`) lie above the pointer.
 */
export function dropIndex(otherMiddles: readonly number[], y: number): number {
  let index = 0;
  for (const middle of otherMiddles) {
    if (y <= middle) break;
    index += 1;
  }
  return index;
}

/** What a screen reader says after a row moves. */
export function describeMove(label: string, index: number, count: number, section: SidebarSection): string {
  return `Moved ${label} to position ${index + 1} of ${count} in ${SIDEBAR_SECTION_TITLES[section]}.`;
}

// --- Sending orders ---

/** One row of a section: `id` keys its place here (channel id, Doc conversation id, or actor id), `target` names it to the server. */
export interface SidebarOrderRow {
  readonly id: string;
  readonly target: string;
}

export interface SidebarOrderController {
  /** Places shown before the server has them, by row id. */
  getSnapshot(): ReadonlyMap<string, number>;
  subscribe(listener: () => void): () => void;
  /** Shows `rows` in this order at once and sends it; while one is on its way, only the latest waiting one follows it. */
  reorder(section: SidebarSection, rows: readonly SidebarOrderRow[]): void;
  dispose(): void;
}

export interface SidebarOrderControllerOptions {
  /** Sends `PUT /api/sidebar/order`. */
  send(section: SidebarSection, targets: readonly string[]): Promise<unknown>;
  /** Fetches the lists the section is drawn from again, resolving once they are in. */
  refresh(section: SidebarSection): Promise<void>;
  /** Tells the owner an order was not kept; the server's own order shows again. */
  onFailed(section: SidebarSection, error: unknown): void;
}

/**
 * Keeps a section in the order the owner just gave it until the server's lists say what it kept. After the latest
 * order of a section is sent, the lists are fetched again and the shown places dropped: what shows then is the
 * server's, so an order sent later from another page wins here too, rather than this page waiting to see its own.
 */
export function createSidebarOrderController(options: SidebarOrderControllerOptions): SidebarOrderController {
  const { send, refresh, onFailed } = options;
  const listeners = new Set<() => void>();
  const shown = new Map<SidebarSection, ReadonlyMap<string, number>>();
  const waiting = new Map<SidebarSection, readonly SidebarOrderRow[]>();
  const sending = new Set<SidebarSection>();
  let snapshot: ReadonlyMap<string, number> = new Map();
  let disposed = false;

  const publish = (): void => {
    const next = new Map<string, number>();
    for (const places of shown.values()) for (const [id, place] of places) next.set(id, place);
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const drain = async (section: SidebarSection, first: readonly SidebarOrderRow[]): Promise<void> => {
    sending.add(section);
    let rows: readonly SidebarOrderRow[] | undefined = first;
    let failure: { readonly error: unknown } | undefined;
    while (rows !== undefined) {
      failure = undefined;
      try {
        await send(
          section,
          rows.map((row) => row.target),
        );
      } catch (error: unknown) {
        failure = { error };
      }
      if (disposed) return;
      rows = waiting.get(section);
      waiting.delete(section);
      if (rows !== undefined) continue;
      try {
        await refresh(section);
      } catch {
        // The lists will come again with the next change; the order shown is dropped either way.
      }
      if (disposed) return;
      rows = waiting.get(section);
      waiting.delete(section);
    }
    sending.delete(section);
    shown.delete(section);
    publish();
    if (failure !== undefined) onFailed(section, failure.error);
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reorder: (section, rows) => {
      if (disposed) return;
      shown.set(section, new Map(rows.map((row, index) => [row.id, index])));
      publish();
      if (sending.has(section)) {
        waiting.set(section, rows);
        return;
      }
      void drain(section, rows);
    },
    dispose: () => {
      disposed = true;
      listeners.clear();
      waiting.clear();
    },
  };
}
