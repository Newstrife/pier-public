import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import type { TaskDayEntryDto, TaskDto } from "@pier/shared/protocol";

import { hashForTaskView, hashForToday } from "../routes.ts";
import { arrangeBoard, waitsOnMe, type HomeFilterValue } from "../tasks/board.ts";
import { waitAge } from "../tasks/liveLabels.ts";
import { mergedPrsChip } from "../tasks/mergedPrs.ts";
import { arrangeDay, dayProjects, needsAttention, ROWS_PER_PROJECT, stuckLabel, type DayGroup } from "../tasks/today.ts";
import { calendarDayKey, daySpan, formatDateKeyDay, formatHourMinute, shiftDateKey } from "../time.ts";
import { ALERT, Avatar, BackLink, CHIP, HEADER, Icon, ICON_BUTTON, QUIET_BUTTON, REF, TONE } from "./bits.tsx";
import { BoardViewSwitch } from "./BoardViewSwitch.tsx";
import { Select } from "./kit.tsx";
import { messageOf, useDisplayTimeZone, useNow, useSession, useTaskDay } from "./session.ts";
import { useLiveWork } from "./useLiveWork.ts";

const PANEL = "min-w-0 rounded-xl border border-ink-200 bg-white shadow-xs dark:border-ink-800 dark:bg-ink-950";
const NOTE = "text-xs text-ink-500 dark:text-ink-400";
const LIST = "divide-y divide-ink-100 dark:divide-ink-800";
const ROW_HOVER = "hover:bg-ink-50 dark:hover:bg-ink-900/60";
const NOWRAP_CHIP = `${CHIP} whitespace-nowrap`;

/**
 * What a day did to the Tasks (T-422), beside the Board's now: what it closed and what it left moving, by project,
 * with the pull requests the closings recorded; today, also what waits on you and what is stuck. `day` is a
 * `YYYY-MM-DD` before today; absent for today.
 */
export function Today({ day }: { readonly day?: string | undefined }) {
  const { me, boardView } = useSession();
  const subscribeView = useCallback((notify: () => void) => boardView.subscribe(notify), [boardView]);
  const getViewSnapshot = useCallback(() => boardView.get(), [boardView]);
  const { home } = useSyncExternalStore(subscribeView, getViewSnapshot);
  const { effective: timeZone } = useDisplayTimeZone();
  const now = useNow(true, 60_000);
  const todayKey = calendarDayKey(new Date(now).toISOString(), timeZone) ?? "";
  const key = day !== undefined && day < todayKey ? day : todayKey;
  const isToday = key === todayKey;
  const span = useMemo(() => {
    const { since, until } = daySpan(key, timeZone);
    return { since: since.toISOString(), until: until.toISOString() };
  }, [key, timeZone]);
  const read = useTaskDay(span);
  const entries = useMemo(() => read.data?.entries ?? [], [read.data]);
  const view = useMemo(() => arrangeDay(entries, home), [entries, home]);
  const projects = useMemo(() => {
    const listed = dayProjects(entries);
    return home === "all" || listed.some((each) => each.value === home) ? listed : [...listed, { value: home, label: home === "none" ? "No Home" : home }];
  }, [entries, home]);

  const { sources, open, agents } = useLiveWork();
  const attention = useMemo(
    () => (!isToday || open.data === undefined ? undefined : needsAttention(arrangeBoard({ ...sources, closed: [] }), now, home)),
    [isToday, open.data, sources, now, home],
  );
  const [stuckOpen, setStuckOpen] = useState(false);
  const releaseTracked = read.data?.release_tracked === true;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className={HEADER}>
        <BackLink />
        <BoardViewSwitch current="today" />
        <nav aria-label="Day" className="flex items-center gap-0.5">
          <a href={hashForToday(shiftDateKey(key, -1))} className={ICON_BUTTON} aria-label="The day before">
            <Icon name="back" />
          </a>
          <span className="px-1 text-sm font-medium whitespace-nowrap tabular-nums" aria-current="date">
            {isToday ? `Today · ${formatDateKeyDay(key)}` : formatDateKeyDay(key)}
          </span>
          {isToday ? (
            <button type="button" className={ICON_BUTTON} aria-label="The day after" disabled>
              <Icon name="next" />
            </button>
          ) : (
            <a href={hashForToday(shiftDateKey(key, 1) < todayKey ? shiftDateKey(key, 1) : undefined)} className={ICON_BUTTON} aria-label="The day after">
              <Icon name="next" />
            </a>
          )}
          {!isToday && (
            <a href={hashForToday()} className={`${QUIET_BUTTON} max-sm:hidden`}>
              Back to today
            </a>
          )}
        </nav>
        <div className="ml-auto flex items-center">
          <Select<HomeFilterValue>
            label="Filter by project"
            value={home}
            options={[{ value: "all", label: "All projects" }, ...projects]}
            onChange={(next) => boardView.update({ home: next })}
            className="max-w-full border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700 shadow-xs hover:bg-ink-50 hover:text-ink-900 dark:border-ink-700 dark:bg-ink-800/60 dark:text-ink-200 dark:hover:bg-ink-800 dark:hover:text-white"
          />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {read.data === undefined ? (
          read.error === null ? (
            <p className="p-4 text-sm text-ink-500">Loading…</p>
          ) : (
            <p role="alert" className={`p-4 ${ALERT}`}>
              {messageOf(read.error)}
            </p>
          )
        ) : (
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-3 py-3 sm:px-5 sm:py-4">
            <section aria-label="The day at a glance" className={`${PANEL} grid ${isToday ? "grid-cols-5" : "grid-cols-3"} gap-0.5 p-1`}>
              <Tile
                value={view.doneCount}
                label="Done"
                short="Done"
                sub={view.canceled.length > 0 ? `${view.canceled.length} canceled, not counted` : `in ${view.done.length} ${view.done.length === 1 ? "project" : "projects"}`}
                target="today-done"
              />
              <Tile value={view.mergedPrs.length} label="Merged PRs" short="PRs" sub="recorded as Tasks were done" target="today-done" />
              <Tile value={view.movingCount} label="Moving" short="Moving" sub={isToday ? "open, with activity today" : "open at the day's end"} target="today-moving" />
              {isToday && (
                <Tile value={attention?.waitingOnYou.length} label="Waiting on you" short="On you" sub="answers and approvals" tone="amber" target="today-you" />
              )}
              {isToday && (
                <Tile
                  value={attention?.stuck.length}
                  label="Stuck"
                  short="Stuck"
                  sub="unattended, or waiting 24h+"
                  tone="rose"
                  target="today-stuck"
                  onClick={() => setStuckOpen(true)}
                />
              )}
            </section>

            {isToday && attention !== undefined && (
              <section className={PANEL} aria-labelledby="today-you">
                <SectionTitle id="today-you" title="Waiting on you" count={attention.waitingOnYou.length} />
                {attention.waitingOnYou.length === 0 ? (
                  <p className={`border-t border-ink-100 px-3 py-2 sm:px-4 dark:border-ink-800 ${NOTE}`}>Nothing waits on you.</p>
                ) : (
                  <ul className={`${LIST} border-t border-ink-100 dark:border-ink-800`}>
                    {attention.waitingOnYou.map(({ task }) => (
                      <Row
                        agents={agents}
                        key={task.id}
                        task={task}
                        time={waitAge(task, now) ?? ""}
                        detail={task.waiting_note?.split("\n")[0]}
                        chips={<span className={`${NOWRAP_CHIP} ${TONE.amber}`}>{task.waiting_on === "approval" ? "Approval" : "Answer"}</span>}
                      />
                    ))}
                  </ul>
                )}
                <div id="today-stuck" className="scroll-mt-3 border-t border-ink-100 dark:border-ink-800">
                  <button
                    type="button"
                    aria-expanded={stuckOpen}
                    onClick={() => setStuckOpen(!stuckOpen)}
                    className={`flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm sm:px-4 ${ROW_HOVER}`}
                  >
                    <span aria-hidden="true" className="text-ink-400">
                      {stuckOpen ? "▾" : "▸"}
                    </span>
                    <span className="font-semibold">Stuck</span>
                    <span className={`font-semibold tabular-nums ${attention.stuck.length > 0 ? "text-rose-600 dark:text-rose-400" : "text-ink-500"}`}>
                      {attention.stuck.length}
                    </span>
                    <span className={`truncate ${NOTE}`}>Unattended, or waiting on someone else or outside Pier for 24h or more</span>
                  </button>
                  {stuckOpen && attention.stuck.length > 0 && (
                    <ul className={`${LIST} border-t border-ink-100 dark:border-ink-800`}>
                      {attention.stuck.map(({ card, reason }) => (
                        <Row
                        agents={agents}
                          key={card.task.id}
                          task={card.task}
                          time=""
                          chips={
                            <span className={`${NOWRAP_CHIP} ${TONE.rose}`}>
                              {stuckLabel(reason)}
                              {reason.kind === "waiting" ? ` · ${waitAge(card.task, now) ?? ""}` : ""}
                            </span>
                          }
                        />
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            )}

            <section className={PANEL} aria-labelledby="today-done">
              <SectionTitle
                id="today-done"
                title="Done"
                count={view.doneCount}
                note={
                  view.mergedPrs.length === 0
                    ? undefined
                    : `${view.mergedPrs.length} merged ${view.mergedPrs.length === 1 ? "PR" : "PRs"} recorded${view.notInBuild > 0 ? ` · ${view.notInBuild} not listed in this build` : ""}`
                }
              />
              {view.done.length === 0 && <Empty text={isToday ? "Nothing done yet today." : "Nothing was done this day."} />}
              {view.done.map((group) => (
                <Group key={`${key} ${group.key}`} group={group} note={doneNote(group)}>
                  {(entry) => <Row agents={agents} key={entry.task.id} task={entry.task} time={formatHourMinute(entry.at, timeZone)} chips={<PrChip entry={entry} />} />}
                </Group>
              ))}
              {view.canceled.length > 0 && (
                <Group
                  key={`${key} canceled`}
                  group={{ key: "canceled", name: "Canceled", entries: view.canceled }}
                  note={`${view.canceled.length} · not counted as done`}
                  limit={0}
                >
                  {(entry) => <Row agents={agents} key={entry.task.id} task={entry.task} time={formatHourMinute(entry.at, timeZone)} chips={null} />}
                </Group>
              )}
            </section>

            <section className={PANEL} aria-labelledby="today-moving">
              <SectionTitle
                id="today-moving"
                title="Moving"
                count={view.movingCount}
                note={isToday ? "open now, with activity today" : "open at the day's end, with activity that day"}
              />
              {view.moving.length === 0 && <Empty text={isToday ? "Nothing has moved yet today." : "Nothing moved this day."} />}
              {view.moving.map((group) => (
                <Group key={`${key} ${group.key}`} group={group} note={`${group.entries.length}`}>
                  {(entry) => (
                    <Row
                        agents={agents}
                      key={entry.task.id}
                      task={entry.task}
                      time={formatHourMinute(entry.at, timeZone)}
                      chips={
                        <>
                          {entry.messages > 0 && (
                            <span className={`${NOTE} whitespace-nowrap tabular-nums`}>
                              {entry.messages} {entry.messages === 1 ? "message" : "messages"}
                            </span>
                          )}
                          {isToday && <LiveChips task={entry.task} me={me.handle} />}
                        </>
                      }
                    />
                  )}
                </Group>
              ))}
            </section>

            <p className={NOTE}>
              {isToday ? "A Task counts once, by where it stands now" : "A Task counts once, by where it stood at the end of the day"} (days in {timeZone}).
              Merged PRs are those recorded as each Task was done; when GitHub merged them is not kept.
              {releaseTracked && " On this server and Not listed in this build compare with the build running now."}
              {read.data.truncated && " Only the 500 most recently active Tasks are shown."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

const doneNote = (group: DayGroup): string => {
  const prs = new Set(group.entries.flatMap((entry) => entry.merged_prs.map((pr) => `${pr.repo.toLowerCase()}#${pr.number}`))).size;
  return `${group.entries.length} done${prs > 0 ? ` · ${prs} ${prs === 1 ? "PR" : "PRs"}` : ""}`;
};

function Tile({
  value,
  label,
  short,
  sub,
  tone,
  target,
  onClick,
}: {
  readonly value: number | undefined;
  readonly label: string;
  readonly short: string;
  readonly sub: string;
  readonly tone?: "amber" | "rose" | undefined;
  /** The id of the section it goes to. */
  readonly target: string;
  readonly onClick?: (() => void) | undefined;
}) {
  const color =
    value === undefined || value === 0 || tone === undefined
      ? ""
      : tone === "amber"
        ? "text-amber-600 dark:text-amber-400"
        : "text-rose-600 dark:text-rose-400";
  return (
    <button
      type="button"
      // The fragment is the page's route: go to the section without touching it.
      onClick={() => {
        onClick?.();
        requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ block: "start" }));
      }}
      className={`block min-w-0 rounded-lg px-1 py-1.5 text-center sm:px-4 sm:py-3 sm:text-left ${ROW_HOVER}`}
    >
      <span className={`block text-xl font-semibold tracking-tight tabular-nums sm:text-3xl ${color}`}>{value ?? "–"}</span>
      <span className="block truncate text-[11px] font-medium sm:text-sm">
        <span className="sm:hidden">{short}</span>
        <span className="max-sm:hidden">{label}</span>
      </span>
      <span className={`block truncate max-sm:hidden ${NOTE}`}>{sub}</span>
    </button>
  );
}

function SectionTitle({ id, title, count, note }: { readonly id: string; readonly title: string; readonly count: number; readonly note?: string | undefined }) {
  return (
    <h2 id={id} className="flex scroll-mt-3 flex-wrap items-baseline gap-x-2 px-3 pt-3 pb-2 text-sm font-semibold sm:px-4">
      {title} <span className={`font-normal tabular-nums ${NOTE}`}>{count}</span>
      {note !== undefined && <span className={`ml-auto font-normal ${NOTE}`}>{note}</span>}
    </h2>
  );
}

const Empty = ({ text }: { readonly text: string }) => (
  <p className={`border-t border-ink-100 px-3 py-2 sm:px-4 dark:border-ink-800 ${NOTE}`}>{text}</p>
);

/** One project's rows, the first `limit` until asked for more. */
function Group({
  group,
  note,
  limit = ROWS_PER_PROJECT,
  children,
}: {
  readonly group: DayGroup;
  readonly note: string;
  readonly limit?: number;
  readonly children: (entry: TaskDayEntryDto) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? group.entries : group.entries.slice(0, limit);
  return (
    <div className="border-t border-ink-100 dark:border-ink-800">
      <h3 className="flex items-baseline gap-2 bg-ink-50/70 px-3 py-1.5 text-xs font-semibold text-ink-700 sm:px-4 dark:bg-ink-900/50 dark:text-ink-200">
        {group.name}
        <span className={`font-normal tabular-nums ${NOTE}`}>{note}</span>
      </h3>
      {shown.length > 0 && <ul className={LIST}>{shown.map(children)}</ul>}
      {group.entries.length > limit && (
        <button type="button" aria-expanded={expanded} className={`${QUIET_BUTTON} mx-2 my-1 sm:mx-3`} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer" : `Show ${group.entries.length - limit} more`}
        </button>
      )}
    </div>
  );
}

function Who({ handle, agent }: { readonly handle: string | null; readonly agent: boolean }) {
  if (handle === null) return <span className={NOTE}>nobody</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-ink-600 dark:text-ink-300">
      <Avatar handle={handle} agent={agent} size="icon" />
      <span className="truncate">{handle}</span>
    </span>
  );
}

/** A Task's line: when, which, its title, what to say of it, and who has it. On a phone, the rest under the title. */
function Row({
  task,
  agents,
  time,
  chips,
  detail,
}: {
  readonly task: TaskDto;
  /** Who of those named is an agent; unknown while loading, when all are drawn as agents. */
  readonly agents: ReadonlySet<string> | undefined;
  readonly time: string;
  readonly chips: ReactNode;
  readonly detail?: string | undefined;
}) {
  const who = <Who handle={task.assignee} agent={task.assignee === null || agents === undefined || agents.has(task.assignee)} />;
  return (
    <li>
      <a
        href={hashForTaskView(task.ref, "conversation")}
        className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-3 py-2 sm:grid-cols-[2.5rem_3.25rem_minmax(0,1fr)_auto_6rem] sm:py-1.5 sm:pr-4 sm:pl-4 ${ROW_HOVER}`}
      >
        <span className={`${NOTE} tabular-nums max-sm:hidden`}>{time}</span>
        <span className="flex">
          <span className={REF}>{task.ref}</span>
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm">{task.title}</span>
          {detail !== undefined && detail !== "" && <span className={`block truncate ${NOTE}`}>{detail}</span>}
        </span>
        <span className="flex flex-wrap items-center justify-end gap-1 max-sm:col-span-2 max-sm:justify-start">
          <span className="sm:hidden">{who}</span>
          {chips}
          {time !== "" && <span className={`${NOTE} tabular-nums sm:hidden`}>· {time}</span>}
        </span>
        <span className="min-w-0 max-sm:hidden">{who}</span>
      </a>
    </li>
  );
}

/** The pull requests a closing recorded, as the Board names them. */
function PrChip({ entry }: { readonly entry: TaskDayEntryDto }) {
  const chip = mergedPrsChip(entry.merged_prs, "done");
  if (chip === null) return null;
  return (
    <span title={chip.title} className={`${NOWRAP_CHIP} ${chip.tone === "sea" ? TONE.sea : TONE.neutral}`}>
      {chip.text}
    </span>
  );
}

/** Where an open Task is now: at work, waiting on whom, or on its pull request. */
function LiveChips({ task, me }: { readonly task: TaskDto; readonly me: string }) {
  const prs = (task.watched_prs ?? []).map(({ pr }) => pr.slice(pr.lastIndexOf("#")));
  return (
    <>
      {prs.length > 0 && <span className={`${NOWRAP_CHIP} ${TONE.neutral}`}>PR {prs.join(", ")}</span>}
      {task.active_run != null ? (
        <span className={`${NOWRAP_CHIP} ${TONE.sea}`}>Running</span>
      ) : task.status === "waiting" ? (
        <span className={`${NOWRAP_CHIP} ${TONE.amber}`}>
          {waitsOnMe(task, me) ? "Waiting on you" : task.waiting_for !== null ? `Waiting on @${task.waiting_for}` : "Waiting outside Pier"}
        </span>
      ) : null}
    </>
  );
}
