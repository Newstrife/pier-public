import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { BoardColumn, BoardColumnId } from "../tasks/board.ts";
import {
  BOOKMARKS_MEDIA_QUERY,
  initialBookmarks,
  isBookmarkColumn,
  latestOut,
  readKeptBookmarks,
  revealBookmark,
  toggleBookmark,
  unreadInColumn,
  writeKeptBookmarks,
  type BookmarkColumnId,
  type BookmarkSide,
} from "../tasks/boardBookmarks.ts";
import { COLUMN_DOT } from "./BoardColumn.tsx";
import { useEscapeLayer } from "./KeyboardShortcuts.tsx";

const subscribeWide = (notify: () => void): (() => void) => {
  if (typeof matchMedia === "undefined") return () => {};
  const query = matchMedia(BOOKMARKS_MEDIA_QUERY);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const isWide = (): boolean => typeof matchMedia !== "undefined" && matchMedia(BOOKMARKS_MEDIA_QUERY).matches;

/** Whether the screen is wide enough for the Board's bookmarks. */
export const useWideBoard = (): boolean => useSyncExternalStore(subscribeWide, isWide, () => false);

const columnSection = (id: BoardColumnId): HTMLElement | null => document.getElementById(`board-column-${id}-list`);

/** Puts focus on the tab of column `id`; false when it has none on screen. */
export function focusBookmark(id: BoardColumnId | undefined): boolean {
  const tab = id === undefined ? null : document.querySelector<HTMLElement>(`[data-board-bookmark="${id}"]`);
  tab?.focus({ preventScroll: true });
  return tab !== null;
}

/**
 * Which bookmarks are out. `toggle` is a person pulling a tab out or folding it, and is kept for `actorId`; `reveal`
 * shows a column for a Task opened or made in it and is not. Escape, while `escapable`, folds the latest one out and
 * gives focus to its tab when focus was in that column.
 */
export function useBoardBookmarks({ actorId, escapable }: { readonly actorId: string; readonly escapable: boolean }) {
  const [state, setState] = useState(() => initialBookmarks(readKeptBookmarks(actorId)));
  const out = useMemo(() => new Set<BoardColumnId>(state.out), [state.out]);
  const latest = useRef(state);
  const scrollTo = useRef<BoardColumnId | undefined>(undefined);
  const focusAfter = useRef<BoardColumnId | undefined>(undefined);

  useEffect(() => writeKeptBookmarks(actorId, state.kept), [actorId, state.kept]);
  useLayoutEffect(() => {
    latest.current = state;
    const shown = scrollTo.current;
    scrollTo.current = undefined;
    if (shown !== undefined) columnSection(shown)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const folded = focusAfter.current;
    focusAfter.current = undefined;
    if (folded !== undefined) focusBookmark(folded);
  }, [state]);

  const toggle = useCallback((id: BookmarkColumnId) => {
    if (!latest.current.out.includes(id)) scrollTo.current = id;
    setState((current) => toggleBookmark(current, id));
  }, []);

  /** `scroll` brings the column into view; leave it off when the side pane reveals the open Task's card itself. */
  const reveal = useCallback((id: BookmarkColumnId, scroll: boolean) => {
    if (latest.current.out.includes(id)) return;
    if (scroll) scrollTo.current = id;
    setState((current) => revealBookmark(current, id));
  }, []);

  const last = latestOut(state);
  useEscapeLayer(escapable && last !== undefined, () => {
    if (last === undefined) return;
    const active = document.activeElement;
    if (active === null || active === document.body || columnSection(last)?.contains(active) === true) focusAfter.current = last;
    setState((current) => toggleBookmark(current, last));
  });

  return { out, toggle, reveal };
}

const TAB =
  "flex w-8 flex-col items-center gap-1.5 py-2.5 text-[13px] font-medium transition-colors outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ink-400";
const TAB_OUT = "bg-white text-ink-900 shadow-xs ring-1 ring-ink-200 dark:bg-ink-800 dark:text-white dark:ring-ink-700";
const TAB_FOLDED =
  "bg-ink-100/70 text-ink-600 hover:bg-ink-200/70 hover:text-ink-900 dark:bg-ink-950/60 dark:text-ink-400 dark:hover:bg-ink-800/70 dark:hover:text-ink-100";

/** The tabs of the folded columns, hanging from the Board's top corner on `side`, each with its count and what is unread in it. */
export function BoardBookmarkStrip({
  bookmarks,
  out,
  side,
  closedNote,
  onToggle,
}: {
  readonly bookmarks: readonly BoardColumn[];
  readonly out: ReadonlySet<BoardColumnId>;
  readonly side: BookmarkSide;
  /** Said in the Closed tab's tooltip, such as that only the newest closed Tasks were loaded. */
  readonly closedNote: string | undefined;
  onToggle(id: BookmarkColumnId): void;
}) {
  return (
    <nav aria-label="Folded columns" className="flex shrink-0 flex-col gap-1.5 pt-4">
      {bookmarks.map((column) => {
        const { id } = column;
        if (!isBookmarkColumn(id)) return null;
        const pulled = out.has(id);
        const unread = unreadInColumn(column);
        const note = id === "closed" ? closedNote : undefined;
        return (
          <button
            key={id}
            type="button"
            data-board-bookmark={id}
            aria-expanded={pulled}
            aria-controls={pulled ? `board-column-${id}-list` : undefined}
            title={`${pulled ? "Fold" : "Show"} ${column.title}${note === undefined ? "" : `. ${note}`}`}
            onClick={() => onToggle(id)}
            className={`${TAB} ${side === "right" ? "rounded-l-lg" : "rounded-r-lg"} ${pulled ? TAB_OUT : TAB_FOLDED} ${
              column.cards.length === 0 && !pulled ? "opacity-60" : ""
            }`}
          >
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${COLUMN_DOT[id]}`} />
            <span className="[writing-mode:vertical-rl]">{column.title}</span>{" "}
            <span className="font-normal text-ink-400 tabular-nums [writing-mode:vertical-rl]">{column.cards.length}</span>
            {unread.tasks > 0 && (
              <>
                <span
                  aria-hidden="true"
                  className={`min-w-4.5 rounded-md px-1 py-px text-center text-[11px] leading-4 font-semibold tabular-nums ${
                    unread.mentioned ? "bg-red-600 text-white" : "bg-ink-200 text-ink-700 dark:bg-ink-700 dark:text-ink-100"
                  }`}
                >
                  {unread.mentioned ? "@ " : ""}
                  {unread.tasks}
                </span>
                <span className="sr-only">
                  , {unread.tasks} with unread messages{unread.mentioned ? ", you are mentioned" : ""}
                </span>
              </>
            )}
          </button>
        );
      })}
    </nav>
  );
}
