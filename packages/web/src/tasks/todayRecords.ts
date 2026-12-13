/**
 * How the Today page (T-558) shows what a day did besides the Tasks: the Docs it changed and the owners' answers and
 * decisions, kept to the project the page is filtered to. Nothing here touches the page.
 */

import type { DayDecisionDto, DayDocDto, DayRecordsResponse } from "@pier/shared/protocol";

import type { HomeFilterValue } from "./board.ts";

export interface DayRecordsView {
  readonly docs: readonly DayDocDto[];
  readonly decisions: readonly DayDecisionDto[];
}

const inHome = (home: string | null, filter: HomeFilterValue): boolean =>
  filter === "all" ? true : filter === "none" ? home === null : home === filter;

/** The day's records in the projects `home` keeps, the latest first, as the server sent them. */
export function arrangeRecords(records: DayRecordsResponse | undefined, home: HomeFilterValue): DayRecordsView {
  if (records === undefined) return { docs: [], decisions: [] };
  return {
    docs: records.docs.filter((doc) => inHome(doc.home, home)),
    decisions: records.decisions.filter((decision) => inHome(decision.task.home, home)),
  };
}

/** The projects the records name, for the page's project filter beside those of its Tasks. */
export function recordProjects(records: DayRecordsResponse | undefined): { readonly value: HomeFilterValue; readonly label: string }[] {
  const seen = new Map<HomeFilterValue, string>();
  for (const home of [...(records?.docs ?? []).map((doc) => doc.home), ...(records?.decisions ?? []).map((each) => each.task.home)]) {
    seen.set(home === null ? "none" : (home as `#${string}`), home ?? "No Home");
  }
  return [...seen].map(([value, label]) => ({ value, label }));
}

/** Both lists of projects, each once, by label. */
export function mergeProjects(
  ...lists: readonly (readonly { readonly value: HomeFilterValue; readonly label: string }[])[]
): { readonly value: HomeFilterValue; readonly label: string }[] {
  const seen = new Map<HomeFilterValue, string>();
  for (const list of lists) for (const { value, label } of list) if (!seen.has(value)) seen.set(value, label);
  return [...seen].map(([value, label]) => ({ value, label })).toSorted((one, other) => one.label.localeCompare(other.label));
}

/** A Doc's versions of the day: `v5 → v8`, or `New · v1 → v3` for one the day made. */
export function versionsText(versions: NonNullable<DayDocDto["versions"]>): string {
  if (versions.from === 0) return versions.to === 1 ? "New · v1" : `New · v1 → v${versions.to}`;
  return `v${versions.from} → v${versions.to}`;
}

/** How many edits, and by whom: `3 edits · max 2, tibo 1`. */
export function authorsText(versions: NonNullable<DayDocDto["versions"]>): string {
  const edits = `${versions.count} ${versions.count === 1 ? "edit" : "edits"}`;
  return `${edits} · ${versions.authors.map(({ handle, count }) => (versions.authors.length === 1 ? handle : `${handle} ${count}`)).join(", ")}`;
}

/** A change of status as a chip says it. */
export const statusText = (status: DayDocDto["statuses"][number]["status"]): string =>
  status === "settled" ? "Settled" : status === "archived" ? "Archived" : "Working again";

export const decisionText = (kind: DayDecisionDto["kind"]): string =>
  kind === "approved" ? "Approved" : kind === "declined" ? "Declined" : "Answered";
