import type { Ref } from "react";
import { COLLAB_HASH, navigateHash } from "../routes.ts";
import type { BoardFocus } from "../tasks/board.ts";
import { Icon, OUTLINE_BUTTON, PRESSED_BUTTON, QUIET_BUTTON } from "./bits.tsx";
import { MoreMenu, type MenuAction } from "./kit.tsx";

/**
 * On a phone the header keeps one focus toggle, New Task and a "More" menu on the title's line (T-355):
 * the rest goes into the menu. Waiting on me and Not listed in this build exclude each other, so they share
 * the toggle's place: the one that is on shows there, pressed, and the other is in the menu.
 * The visible buttons stay compact; an `after:` box (measured from inside the border) stretches their touch target to the 44px line.
 */
const PHONE_TARGET = "relative max-[360px]:gap-1 max-[360px]:px-1.5 max-sm:after:absolute max-sm:after:inset-x-0 max-sm:after:-inset-y-2.5";

export function BoardHeaderActions({
  focus,
  waitingCount,
  undeployedCount,
  releaseTracked,
  hasUnreadTasks,
  markingAllRead,
  onMarkAllRead,
  onFocus,
  onNewTask,
  newTaskButtonRef,
}: {
  readonly focus: BoardFocus;
  readonly waitingCount: number;
  /** The badge for Not listed in this build, such as "12+"; empty for none. */
  readonly undeployedCount: string;
  readonly releaseTracked: boolean;
  readonly hasUnreadTasks: boolean;
  readonly markingAllRead: boolean;
  onMarkAllRead(): void;
  onFocus(next: BoardFocus): void;
  onNewTask(): void;
  readonly newTaskButtonRef: Ref<HTMLButtonElement>;
}) {
  const onlyMine = focus === "waiting_on_me";
  const onlyNotInBuild = focus === "not_in_build";
  const phoneMenu: MenuAction[] = [];
  if (hasUnreadTasks && !markingAllRead) phoneMenu.push({ label: "Mark all read", onSelect: onMarkAllRead });
  if (onlyNotInBuild) {
    phoneMenu.push({ label: `Waiting on me${waitingCount > 0 ? ` (${waitingCount})` : ""}`, onSelect: () => onFocus("waiting_on_me") });
  } else if (releaseTracked) {
    phoneMenu.push({
      label: `Not listed in this build${undeployedCount === "" ? "" : ` (${undeployedCount})`}`,
      onSelect: () => onFocus("not_in_build"),
    });
  }
  phoneMenu.push({ label: "Collab", onSelect: () => navigateHash(COLLAB_HASH, "push") });

  return (
    <div className="ml-auto flex flex-wrap items-center gap-1.5 max-[360px]:gap-1 max-sm:min-h-11 max-sm:flex-nowrap sm:order-last">
      {hasUnreadTasks && (
        <button type="button" className={`${QUIET_BUTTON} max-sm:hidden`} title="Mark all read" disabled={markingAllRead} onClick={onMarkAllRead}>
          <Icon name="check" className="my-px hidden size-3.5 lg:@max-[40rem]:block" />
          <span className="lg:@max-[40rem]:sr-only">{markingAllRead ? "Marking…" : "Mark all read"}</span>
        </button>
      )}
      {releaseTracked && (
        <button
          type="button"
          aria-pressed={onlyNotInBuild}
          title="Done Tasks with merged pull requests not listed in this server build"
          onClick={() => onFocus(onlyNotInBuild ? "all" : "not_in_build")}
          className={`${onlyNotInBuild ? PRESSED_BUTTON : `${OUTLINE_BUTTON} max-sm:hidden`} ${PHONE_TARGET}`}
        >
          <span className="max-sm:hidden lg:@max-[40rem]:hidden">Not listed in this build</span>
          <span className="hidden max-sm:inline lg:@max-[40rem]:inline">Not in build</span>
          {undeployedCount !== "" && (
            <span className="inline-flex min-w-4 items-center justify-center rounded bg-sky-600 px-1 text-center text-[11px] leading-4 font-semibold text-white tabular-nums dark:bg-sky-500">
              {undeployedCount}
            </span>
          )}
        </button>
      )}
      <a
        href={COLLAB_HASH}
        title="Who reached whom: mentions, direct messages, Tasks given and questions asked"
        className={`${OUTLINE_BUTTON} max-sm:hidden`}
      >
        Collab
      </a>
      <button
        type="button"
        aria-pressed={onlyMine}
        onClick={() => onFocus(onlyMine ? "all" : "waiting_on_me")}
        className={`${onlyMine ? PRESSED_BUTTON : OUTLINE_BUTTON} ${onlyNotInBuild ? "max-sm:hidden" : ""} ${PHONE_TARGET}`}
      >
        Waiting on me
        {waitingCount > 0 && (
          <span className="inline-flex min-w-4 items-center justify-center rounded bg-signal-700 px-1 text-center dark:bg-signal-300 dark:text-ink-950 text-[11px] leading-4 font-semibold text-white tabular-nums">
            {waitingCount}
          </span>
        )}
      </button>
      <button ref={newTaskButtonRef} type="button" onClick={onNewTask} title="New Task" className={`${OUTLINE_BUTTON} ${PHONE_TARGET}`}>
        <Icon name="plus" className="my-px size-3.5" />
        <span className="max-sm:sr-only lg:@max-[40rem]:sr-only">New Task</span>
      </button>
      <MoreMenu
        label="More Board actions"
        actions={phoneMenu}
        align="end"
        triggerClassName="relative sm:hidden after:absolute after:inset-x-0 after:-inset-y-2"
      />
    </div>
  );
}
