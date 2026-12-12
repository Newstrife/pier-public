/**
 * The Board's bookmarks (T-420). On a wide screen To do, Backlog and Closed, which are looked up rather than worked in,
 * fold into a strip of vertical tabs hanging from one top corner of the Board, each with its count. Pulling one out
 * puts it back as an ordinary column on that side of the row, so keyboard moves, the open Task's column and scroll
 * positions work as for any other column; several may be out at once. Which ones a person pulled out by hand is kept
 * per browser and actor. One shown only because a Task in it was opened or just made is not kept, and neither is
 * anything shown while a focus filter is on. Below the wide breakpoint the Board is as it was: To do and Closed are
 * columns and Backlog is a toggle in the header.
 */

import { visibleBoardColumns, type BoardColumn, type BoardColumnId, type BoardFocus } from "./board.ts";

export const BOOKMARK_COLUMNS = ["todo", "backlog", "closed"] as const satisfies readonly BoardColumnId[];
export type BookmarkColumnId = (typeof BOOKMARK_COLUMNS)[number];

export const isBookmarkColumn = (id: BoardColumnId): id is BookmarkColumnId =>
  (BOOKMARK_COLUMNS as readonly BoardColumnId[]).includes(id);

/** Which top corner of the Board the bookmarks hang from; a column pulled out joins the row on that side. */
export type BookmarkSide = "left" | "right";
export const BOOKMARK_SIDE: BookmarkSide = "right";

/** Tailwind's `lg`: from here the columns share the Board's width, so folding some gives the others room. */
export const BOOKMARKS_MEDIA_QUERY = "(min-width: 64rem)";

export interface BoardLayout {
  /** The columns on screen, left to right, which is also the order keyboard moves go. */
  readonly columns: readonly BoardColumn[];
  /** The tabs, top to bottom, pulled out or not; empty when the Board shows no bookmarks. */
  readonly bookmarks: readonly BoardColumn[];
}

/**
 * What the Board draws. Without bookmarks (a narrow screen, or a focus filter, which shows one column of its own)
 * the columns are those `visibleBoardColumns` gives, Backlog shown when it is out. With them every bookmark column
 * becomes a tab and only those `out` are columns, empty or not, so pulling out an empty one still shows where it is.
 */
export function layOutBoard(
  columns: readonly BoardColumn[],
  focus: BoardFocus,
  { wide, out, side = BOOKMARK_SIDE }: { readonly wide: boolean; readonly out: ReadonlySet<BoardColumnId>; readonly side?: BookmarkSide },
): BoardLayout {
  if (!wide || focus !== "all") return { columns: visibleBoardColumns(columns, focus, out.has("backlog")), bookmarks: [] };
  const live = columns.filter(({ id, cards }) => !isBookmarkColumn(id) && cards.length > 0);
  const bookmarks = columns.filter(({ id }) => isBookmarkColumn(id));
  const pulled = bookmarks.filter(({ id }) => out.has(id));
  return { columns: side === "right" ? [...live, ...pulled] : [...pulled, ...live], bookmarks };
}

/** The column, as the Board arranged it, that holds the Task `ref`. */
export function columnHolding(columns: readonly BoardColumn[], ref: string): BoardColumnId | undefined {
  const wanted = ref.toUpperCase();
  return columns.find((column) => column.cards.some((card) => card.task.ref === wanted))?.id;
}

/** How many Tasks sit in tabs that are folded, so an otherwise empty Board can say where they are. */
export function foldedTaskCount(layout: BoardLayout, out: ReadonlySet<BoardColumnId>): number {
  return layout.bookmarks.reduce((sum, column) => (out.has(column.id) ? sum : sum + column.cards.length), 0);
}

/** How many of a column's Tasks have something unread, and whether any of it mentions the reader. */
export function unreadInColumn(column: BoardColumn): { readonly tasks: number; readonly mentioned: boolean } {
  let tasks = 0;
  let mentioned = false;
  for (const { inbox } of column.cards) {
    if (inbox === undefined) continue;
    tasks += 1;
    mentioned ||= inbox.mentioned;
  }
  return { tasks, mentioned };
}

export interface BookmarkState {
  /** Pulled out by hand: what the person wants out each time. */
  readonly kept: readonly BookmarkColumnId[];
  /** Everything out now, in the order it came out, so Escape folds the latest first. */
  readonly out: readonly BookmarkColumnId[];
}

export const initialBookmarks = (kept: readonly BookmarkColumnId[]): BookmarkState => ({ kept, out: kept });

/** A person pulls a tab out, or folds it back. */
export function toggleBookmark(state: BookmarkState, id: BookmarkColumnId): BookmarkState {
  if (state.out.includes(id)) {
    return { kept: state.kept.filter((other) => other !== id), out: state.out.filter((other) => other !== id) };
  }
  return { kept: [...state.kept.filter((other) => other !== id), id], out: [...state.out, id] };
}

/** Shows a column for a Task that was opened or made in it, without making it a preference. */
export function revealBookmark(state: BookmarkState, id: BookmarkColumnId): BookmarkState {
  return state.out.includes(id) ? state : { ...state, out: [...state.out, id] };
}

/** The column Escape folds: the one that came out last. */
export const latestOut = (state: BookmarkState): BookmarkColumnId | undefined => state.out.at(-1);

export type BookmarkStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const browserStorage = (): BookmarkStorage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

export const BOARD_BOOKMARKS_STORAGE_PREFIX = "pier.board.bookmarks.";

/** The tabs a person pulled out by hand, as this browser last saw them for `actorId`. */
export function readKeptBookmarks(actorId: string, storage: BookmarkStorage | undefined = browserStorage()): BookmarkColumnId[] {
  if (actorId === "" || storage === undefined) return [];
  try {
    const parsed = JSON.parse(storage.getItem(`${BOARD_BOOKMARKS_STORAGE_PREFIX}${actorId}`) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return BOOKMARK_COLUMNS.filter((id) => parsed.includes(id));
  } catch {
    return [];
  }
}

export function writeKeptBookmarks(
  actorId: string,
  kept: readonly BookmarkColumnId[],
  storage: BookmarkStorage | undefined = browserStorage(),
): void {
  if (actorId === "" || storage === undefined) return;
  const key = `${BOARD_BOOKMARKS_STORAGE_PREFIX}${actorId}`;
  try {
    if (kept.length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(kept));
  } catch {
    // Storage may be unavailable or full in private browsing.
  }
}
