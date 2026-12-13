/**
 * How far one piece of work has got (T-593, D-24): the Tasks labelled `outcome=<a Doc>`, read from
 * `GET /api/tasks?status=all&label=outcome=D-n` page by page, summed up and ordered for the Doc page and the Board.
 * Nothing here is stored or guessed: no Task is taken to mean the goal is reached (that is the Doc's status line).
 */

import { outcomeOf, type TaskDto, type TaskStatus, type TaskWaitingOn } from "@pier/shared/protocol";

/** How the rows are grouped, in the order they are shown. */
export const OUTCOME_GROUPS = ["you", "waiting", "in_progress", "todo", "backlog", "done", "canceled"] as const;
export type OutcomeGroup = (typeof OUTCOME_GROUPS)[number];

/** Rows shown before the rest folds away. */
export const OUTCOME_ROWS_SHOWN = 8;

export interface OutcomePr {
  /** `owner/name#366` in lower case: the same pull request of two Tasks is counted once. */
  readonly key: string;
  /** `#366`, or `owner/name#366` when the Tasks name more than one repository. */
  readonly name: string;
  readonly url: string | null;
  readonly state: "merged" | "open";
  /** For a merged one, when the server can tell: listed in this server's build or not. */
  readonly release?: "listed" | "unlisted" | undefined;
}

export interface OutcomeRow {
  readonly task: TaskDto;
  readonly group: OutcomeGroup;
  /** Whom it waits on now, and for what. */
  readonly waits?: { readonly who: string | null; readonly on: TaskWaitingOn; readonly since: string | null; readonly note: string | null } | undefined;
  /** The Tasks it needs first that are not done. */
  readonly heldUpBy: readonly string[];
  readonly prs: readonly OutcomePr[];
  /** Every approval or refusal, the newest last. */
  readonly decisions: TaskDto["decisions"];
}

export interface OutcomeSummary {
  readonly total: number;
  /** How many Tasks are in each status, in `TASK_STATUSES` order, only those with some. */
  readonly statuses: readonly { readonly status: TaskStatus; readonly count: number }[];
  /** How many wait on the reader. */
  readonly onYou: number;
  readonly prs: { readonly merged: number; readonly listed: number; readonly unlisted: number; readonly open: number };
  readonly decisions: number;
  readonly rows: readonly OutcomeRow[];
  /** The server had more than the pages read: counts are of those read. */
  readonly truncated: boolean;
}

const STATUS_ORDER: readonly TaskStatus[] = ["waiting", "in_progress", "todo", "backlog", "done", "canceled"];

function groupOf(task: TaskDto, me: string): OutcomeGroup {
  if (task.status === "waiting") return task.waiting_for?.toLowerCase() === me.toLowerCase() ? "you" : "waiting";
  return task.status;
}

const groupOrder = (row: OutcomeRow): number => OUTCOME_GROUPS.indexOf(row.group);

const PR_PATTERN = /^([^/\s]+\/[^#\s]+)#(\d+)$/;

function prsOf(task: TaskDto, manyRepos: boolean): OutcomePr[] {
  const name = (repo: string, number: number) => (manyRepos ? `${repo}#${number}` : `#${number}`);
  const merged = (task.merged_prs ?? []).map(
    (pr): OutcomePr => ({
      key: `${pr.repo.toLowerCase()}#${pr.number}`,
      name: name(pr.repo, pr.number),
      url: pr.url,
      state: "merged",
      release: pr.deployed === undefined ? undefined : pr.deployed ? "listed" : "unlisted",
    }),
  );
  const seen = new Set((task.merged_prs ?? []).map((pr) => `${pr.repo.toLowerCase()}#${pr.number}`));
  const open = (task.watched_prs ?? []).flatMap(({ pr }): OutcomePr[] => {
    const match = PR_PATTERN.exec(pr);
    if (match === null || seen.has(pr.toLowerCase())) return [];
    const [, repo = "", number = ""] = match;
    return [{ key: pr.toLowerCase(), name: name(repo, Number(number)), url: `https://github.com/${repo}/pull/${number}`, state: "open" }];
  });
  return [...merged, ...open];
}

/** The Tasks of one piece of work as the reader `me` sees them, summed up, each group newest first. */
export function outcomeSummary(tasks: readonly TaskDto[], me: string, truncated = false): OutcomeSummary {
  const repos = new Set(
    tasks.flatMap((task) => [
      ...(task.merged_prs ?? []).map((pr) => pr.repo.toLowerCase()),
      ...(task.watched_prs ?? []).map(({ pr }) => pr.slice(0, pr.indexOf("#")).toLowerCase()),
    ]),
  );
  const rows = tasks.map((task): OutcomeRow => {
    const waiting = task.status === "waiting" && task.waiting_on !== null;
    return {
      task,
      group: groupOf(task, me),
      ...(waiting ? { waits: { who: task.waiting_for, on: task.waiting_on ?? "answer", since: task.waiting_since, note: task.waiting_note } } : {}),
      heldUpBy: task.status === "done" || task.status === "canceled" ? [] : task.depends_on.filter((link) => link.status !== "done").map((link) => link.ref),
      prs: prsOf(task, repos.size > 1),
      decisions: task.decisions,
    };
  });
  const sorted = rows.toSorted((a, b) => groupOrder(a) - groupOrder(b) || b.task.updated_at.localeCompare(a.task.updated_at));
  // Each pull request once, however many Tasks name it; merged wins over open, and a known release over none.
  const byKey = new Map<string, OutcomePr>();
  for (const pr of rows.flatMap((row) => row.prs)) {
    const had = byKey.get(pr.key);
    if (had === undefined || (had.state === "open" && pr.state === "merged") || (had.release === undefined && pr.release !== undefined)) byKey.set(pr.key, pr);
  }
  const prs = [...byKey.values()];
  return {
    total: tasks.length,
    statuses: STATUS_ORDER.map((status) => ({ status, count: tasks.filter((task) => task.status === status).length })).filter(({ count }) => count > 0),
    onYou: rows.filter((row) => row.group === "you").length,
    prs: {
      merged: prs.filter((pr) => pr.state === "merged").length,
      listed: prs.filter((pr) => pr.release === "listed").length,
      unlisted: prs.filter((pr) => pr.release === "unlisted").length,
      open: prs.filter((pr) => pr.state === "open").length,
    },
    decisions: rows.reduce((sum, row) => sum + row.decisions.length, 0),
    rows: sorted,
    truncated,
  };
}

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** The summary as one line: `5 Tasks: 3 done, 2 in progress · 1 waits on you · PRs: 4 merged (3 on this server), 1 open`. */
export function outcomeLine(summary: OutcomeSummary): string {
  if (summary.total === 0) return "No Tasks yet";
  const statuses = summary.statuses.map(({ status, count }) => `${count} ${status.replace("_", " ")}`).join(", ");
  const parts = [`${plural(summary.total, "Task")}${summary.truncated ? " or more" : ""}: ${statuses}`];
  if (summary.onYou > 0) parts.push(`${summary.onYou} ${summary.onYou === 1 ? "waits" : "wait"} on you`);
  const { merged, listed, unlisted, open } = summary.prs;
  const release = [listed > 0 ? `${listed} on this server` : "", unlisted > 0 ? `${unlisted} not in this build` : ""].filter((each) => each !== "");
  const prs = [merged > 0 ? `${merged} merged${release.length > 0 ? ` (${release.join(", ")})` : ""}` : "", open > 0 ? `${open} open` : ""].filter((each) => each !== "");
  if (prs.length > 0) parts.push(`PRs: ${prs.join(", ")}`);
  return parts.join(" · ");
}

/** Whom a row waits on, said briefly: `waits on @ada for approval`, `waits on something outside Pier`. */
export function waitsLabel(waits: NonNullable<OutcomeRow["waits"]>, me: string): string {
  if (waits.on === "external") return "waits on something outside Pier";
  const who = waits.who === null ? "someone" : waits.who.toLowerCase() === me.toLowerCase() ? "you" : `@${waits.who}`;
  return `waits on ${who}${waits.on === "approval" ? " for approval" : " for an answer"}`;
}

/** A row's decisions, said briefly: `approved by ada` for the last, with how many there were before it. */
export function decisionsLabel(decisions: OutcomeRow["decisions"]): string | null {
  const last = decisions.at(-1);
  if (last === undefined) return null;
  const said = `${last.decision === "approved" ? "approved" : "declined"} by ${last.decided_by}`;
  return decisions.length === 1 ? said : `${said} (${plural(decisions.length, "decision")})`;
}

const docNumber = (doc: string): number => Number(doc.slice(2));

/** One piece of work the Board can show on its own: a Doc some open Task is labelled with. */
export interface OutcomeOption {
  readonly doc: string;
  /** Its open Tasks: the Board reads every open Task, so this is the whole count. */
  readonly open: number;
  readonly onYou: number;
}

/**
 * The Docs open Tasks are labelled with, what waits on the reader first, then the most open work. Closed Tasks are
 * left out: the Board reads only the newest of them, so a count of them would be short (T-593:10).
 */
export function outcomeOptions(openTasks: readonly TaskDto[], me: string): OutcomeOption[] {
  const byDoc = new Map<string, { open: number; onYou: number }>();
  for (const task of openTasks) {
    const doc = outcomeOf(task.labels);
    if (doc === undefined || task.status === "done" || task.status === "canceled") continue;
    const counts = byDoc.get(doc) ?? { open: 0, onYou: 0 };
    counts.open += 1;
    if (groupOf(task, me) === "you") counts.onYou += 1;
    byDoc.set(doc, counts);
  }
  return [...byDoc]
    .map(([doc, counts]) => ({ doc, ...counts }))
    .toSorted((a, b) => b.onYou - a.onYou || b.open - a.open || docNumber(b.doc) - docNumber(a.doc));
}

/** `D-82 iOS route · 3 open · 1 waits on you`, the title left out when the Doc is not listed. */
export function outcomeOptionLabel(option: OutcomeOption, title: string | undefined): string {
  const parts = [title === undefined ? option.doc : `${option.doc} ${title}`, `${option.open} open`];
  if (option.onYou > 0) parts.push(`${option.onYou} ${option.onYou === 1 ? "waits" : "wait"} on you`);
  return parts.join(" · ");
}
