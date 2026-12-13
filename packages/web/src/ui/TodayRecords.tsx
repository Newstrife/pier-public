import { useState, type ReactNode } from "react";

import { parseRef, type DayDecisionDto, type DayDocDto } from "@pier/shared/protocol";

import { hashForDoc, hashForRef } from "../routeHash.ts";
import { authorsText, decisionText, statusText, versionsText, type DayRecordsView } from "../tasks/todayRecords.ts";
import { formatHourMinute } from "../time.ts";
import { CHIP, QUIET_BUTTON, REF, TONE } from "./bits.tsx";
import { Empty, LIST, NOTE, PANEL, ROW_HOVER, SectionTitle } from "./todayParts.tsx";

/** How many rows a section shows before "Show more". */
const ROWS = 8;
const NOWRAP_CHIP = `${CHIP} whitespace-nowrap`;

/**
 * The Docs a day changed and the owners' answers and decisions in it (T-558), beside its Tasks: read from what
 * Pier already records, never written as a day's Doc.
 */
export function TodayRecords({ view, isToday, zone, viewer, loading, failed, truncated }: {
  readonly view: DayRecordsView;
  readonly isToday: boolean;
  readonly zone: string;
  readonly viewer: string;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly truncated: boolean;
}) {
  const note = (what: string) => (loading ? "Loading…" : failed ? `Could not read ${what}.` : undefined);
  const edits = view.docs.reduce((sum, doc) => sum + (doc.versions?.count ?? 0), 0);
  return (
    <div className="td-pair td-projects td-records">
      <section className={PANEL} aria-labelledby="today-docs">
        <SectionTitle id="today-docs" title="Docs" count={view.docs.length}
          note={view.docs.length === 0 ? undefined : `${edits} ${edits === 1 ? "edit" : "edits"}${truncated ? " · incomplete" : ""}`} />
        {view.docs.length === 0 && <Empty text={note("Docs") ?? (isToday ? "No Doc changed yet today." : "No Doc changed this day.")} />}
        <Rows items={view.docs}>
          {(doc) => <DocRow key={doc.ref} doc={doc} time={formatHourMinute(doc.at, zone)} />}
        </Rows>
      </section>
      <section className={PANEL} aria-labelledby="today-decisions">
        <SectionTitle id="today-decisions" title="Decisions" count={view.decisions.length}
          note={truncated ? "incomplete" : "answers and approvals by the owner"} />
        {view.decisions.length === 0 && <Empty text={note("decisions") ?? (isToday ? "Nothing decided yet today." : "Nothing was decided this day.")} />}
        <Rows items={view.decisions}>
          {(decision) => <DecisionRow key={decision.ref} decision={decision} viewer={viewer} time={formatHourMinute(decision.at, zone)} />}
        </Rows>
      </section>
    </div>
  );
}

function Rows<T>({ items, children }: { readonly items: readonly T[]; readonly children: (item: T) => ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const shown = expanded ? items : items.slice(0, ROWS);
  return (
    <div className="border-t border-ink-100 dark:border-ink-800">
      <ul className={LIST}>{shown.map(children)}</ul>
      {items.length > ROWS && (
        <button type="button" aria-expanded={expanded} className={`${QUIET_BUTTON} mx-2 my-1 sm:mx-3`} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer" : `Show ${items.length - ROWS} more`}
        </button>
      )}
    </div>
  );
}

/** One line of a record: when, which, its title and what was done, and chips. On a phone, the chips under the title. */
function Line({ href, time, refText, title, detail, chips }: {
  readonly href: string | undefined; readonly time: string; readonly refText: string;
  readonly title: string; readonly detail: ReactNode; readonly chips: ReactNode;
}) {
  return (
    <li>
      <a data-pane-link="today" href={href} className={`td-task td-record ${ROW_HOVER}`}>
        <span className={`${NOTE} tabular-nums td-clock`}>{time}</span>
        <span className="flex"><span className={REF}>{refText}</span></span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{title}</span>
          {detail}
        </span>
        <span className="flex flex-wrap items-center justify-end gap-1 td-chips">
          {chips}
          {time !== "" && <span className={`${NOTE} tabular-nums td-mobile`}>· {time}</span>}
        </span>
      </a>
    </li>
  );
}

function DocRow({ doc, time }: { readonly doc: DayDocDto; readonly time: string }) {
  return (
    <Line
      href={hashForDoc(doc.ref)} time={time} refText={doc.ref} title={doc.title}
      detail={doc.versions && <span className={`block truncate ${NOTE}`}>{authorsText(doc.versions)}</span>}
      chips={<>
        {doc.versions && <span className={`${NOWRAP_CHIP} ${TONE.neutral}`}>{versionsText(doc.versions)}</span>}
        {doc.statuses.map((change) => (
          <span key={`${change.status} ${change.at}`} title={`by ${change.by}`}
            className={`${NOWRAP_CHIP} ${change.status === "settled" ? TONE.emerald : TONE.neutral}`}>
            {statusText(change.status)}
          </span>
        ))}
      </>}
    />
  );
}

const DECISION_TONE = { approved: TONE.emerald, declined: TONE.rose, answered: TONE.sea } as const;

function DecisionRow({ decision, viewer, time }: { readonly decision: DayDecisionDto; readonly viewer: string; readonly time: string }) {
  const ref = parseRef(decision.ref);
  const said = [decision.request, decision.text].filter((part): part is string => part !== null);
  return (
    <Line
      href={ref && hashForRef(ref, viewer)} time={time} refText={decision.ref} title={decision.task.title}
      detail={<>
        {decision.request !== null && <span className={`block truncate ${NOTE}`} title={decision.request}>{decision.request}</span>}
        {decision.text !== null && <span className="block truncate text-xs text-ink-700 dark:text-ink-200" title={said.join("\n")}>→ {decision.text}</span>}
      </>}
      chips={<span className={`${NOWRAP_CHIP} ${DECISION_TONE[decision.kind]}`}>{decisionText(decision.kind)}</span>}
    />
  );
}
