import type { MeResponse, RunDto } from "@pier/shared/protocol";

import type { BoardColumn, BoardColumnId } from "../tasks/board.ts";
import type { TaskReplyChoice } from "../tasks/taskFormDrafts.ts";
import { Card } from "./BoardCard.tsx";
import { boardColumnClasses, boardColumnLayout } from "./boardColumnClasses.ts";

/** Each column's color, as a dot by its title. */
export const COLUMN_DOT: Record<BoardColumn["id"], string> = {
  backlog: "border border-dashed border-ink-400",
  todo: "border-[1.5px] border-ink-400",
  requests: "bg-signal-600 dark:bg-signal-300",
  running: "bg-working",
  waiting: "bg-sky-600",
  unattended: "bg-amber-700 dark:bg-amber-300",
  in_progress: "bg-ink-400",
  closed: "bg-emerald-500",
};

/** A column of the Board. One `pulled` out of the bookmarks is never a narrow rail, so its tab's column shows even empty. */
export function Column({
  column,
  singleColumn,
  pulled = false,
  me,
  agents,
  runs,
  now,
  displayTimeZone,
  selectedTaskRef,
  note,
  onRegisterList,
  onColumnScroll,
  onRegisterCard,
  onSelectCard,
  onOpenReply,
}: {
  readonly column: BoardColumn;
  readonly singleColumn: boolean;
  readonly pulled?: boolean;
  readonly me: MeResponse["actor"];
  readonly agents: ReadonlySet<string>;
  readonly runs: readonly RunDto[] | undefined;
  readonly now: number;
  readonly displayTimeZone: string;
  readonly selectedTaskRef: string | undefined;
  readonly note?: string | undefined;
  onRegisterList(columnId: BoardColumnId, element: HTMLUListElement | null): void;
  onColumnScroll(columnId: BoardColumnId, element: HTMLUListElement): void;
  onRegisterCard(ref: string, element: HTMLAnchorElement | null): void;
  onSelectCard(ref: string): void;
  onOpenReply(ref: string, choice: TaskReplyChoice | undefined, request: string | null): void;
}) {
  const titleId = `board-column-${column.id}`;
  const layout = boardColumnLayout({ id: column.id, singleColumn, empty: column.cards.length === 0 && !pulled, hasNote: note !== undefined });
  const classes = boardColumnClasses(layout);
  return (
    <section
      id={`${titleId}-list`}
      aria-labelledby={titleId}
      className={`flex max-h-full shrink-0 snap-start flex-col rounded-xl bg-ink-100/70 dark:bg-ink-950/60 ${classes.section}`}
    >
      <h2 id={titleId} className={`flex items-center gap-2 pt-3 text-[13px] font-semibold text-ink-800 dark:text-ink-200 ${classes.heading}`}>
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${COLUMN_DOT[column.id]}`} />
        <span className={classes.title}>{column.title}</span>
        <span className="text-xs font-medium text-ink-500 tabular-nums dark:text-ink-400">{column.cards.length}</span>
      </h2>
      <ul
        ref={(element) => onRegisterList(column.id, element)}
        onScroll={(event) => onColumnScroll(column.id, event.currentTarget)}
        className={`min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2 ${classes.list}`}
      >
        {column.cards.map((card) => (
          <Card
            key={card.task.id}
            card={card}
            compact={layout === "compact"}
            me={me}
            agents={agents}
            runs={runs}
            now={now}
            displayTimeZone={displayTimeZone}
            selected={selectedTaskRef === card.task.ref}
            onRegisterCard={onRegisterCard}
            onSelectCard={onSelectCard}
            onOpenReply={onOpenReply}
          />
        ))}
        {column.cards.length === 0 && (
          <li className="rounded-lg border border-dashed border-ink-200 py-6 text-center text-xs text-ink-400 dark:border-ink-800">
            Nothing here
          </li>
        )}
      </ul>
      {note !== undefined && <p className="px-3 pb-2.5 text-xs text-ink-400">{note}</p>}
    </section>
  );
}
