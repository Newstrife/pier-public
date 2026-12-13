import { type ReactNode } from "react";

import { todayPaneHash, type TodayPanel } from "../paneRoute.ts";
import { type Hour, type ReportDay, usageFigures, waitText } from "../tasks/todayReport.ts";
import { formatDateKeyShort, formatHourMinute } from "../time.ts";
import { Icon } from "./bits.tsx";
import { usePane } from "./PaneContext.ts";

export function ReportLink({ panel, children, className, label }: {
  panel: TodayPanel; children: ReactNode; className?: string; label?: string;
}) {
  const { base } = usePane();
  return (
    <a className={className} aria-label={label} data-pane-link="today" href={todayPaneHash(base, panel)}>
      {children}
    </a>
  );
}

export const Next = () => <Icon name="next" className="size-3.5 shrink-0" />;

type Metric = "done" | "merged" | "tokens" | "cost" | "asks" | "wait";

function figure(row: ReportDay, metric: Metric) {
  const { tokens, usd, amount, tokenText, partial } = usageFigures(row.usage);
  if (metric === "tokens") return { value: tokens, text: tokenText };
  if (metric === "cost") return { value: usd, text: amount + (partial ? " partial" : "") };
  if (metric === "wait") return { value: row.wait, text: waitText(row.wait) };
  return { value: row[metric], text: String(row[metric] ?? "—") + (metric !== "asks" && row.truncated ? " (limited)" : "") };
}

/** The whole miniature plot opens its data table. Each larger target exposes the exact value on focus as well. */
function Trend({ days, metric, label, large = false }: {
  days: readonly ReportDay[]; metric: Metric; label: string; large?: boolean;
}) {
  const points = days.map((day) => ({ ...figure(day, metric), date: day.date }));
  const largest = Math.max(1, ...points.map((p) => p.value ?? 0));
  const violet = metric === "tokens" || metric === "cost" || metric === "wait";
  return (
    <ReportLink panel="week" label={label + ", seven-day table"} className={`td-spark${violet ? " td-purple" : ""}${large ? " td-large" : ""}`}>
      {points.map(({ value, text, date }) => (
        <span key={date} title={`${formatDateKeyShort(date)} · ${text}`}>
          {value === null ? <small>–</small> : <i style={{ height: `${100 * value / largest}%` }} />}
          {large && <small className="td-date">{Number(date.slice(-2))}</small>}
        </span>
      ))}
    </ReportLink>
  );
}

export function DayMetrics({ days, full, notInBuild, moving }: {
  days: readonly ReportDay[]; full: boolean; notInBuild: number; moving: number | undefined;
}) {
  const day = days.at(-1)!;
  const usage = usageFigures(day.usage);
  const tile = (label: string, value: ReactNode, note: ReactNode, metric: Metric, panel: TodayPanel) => (
    <div className="td-tile">
      <ReportLink panel={panel}><span>{label}</span><strong>{value}</strong></ReportLink>
      {full && <Trend days={days} metric={metric} label={label} />}
      <small>{note}</small>
    </div>
  );
  return (
    <section aria-label="The day at a glance" className={`td-panel td-strip${full ? "" : " td-short"}`}>
      {tile("Tasks done", day.done ?? "—", <ReportLink panel="moving">{moving ?? "—"} moving{day.truncated && " · limited"}</ReportLink>, "done", "done")}
      {tile("Merged PRs", day.merged ?? "—", notInBuild ? <ReportLink panel="merged">{notInBuild} outside this build</ReportLink> : "Recorded at closing", "merged", "merged")}
      {full && <>
        {tile("Tokens", usage.tokenText, day.usage ? <ReportLink panel="usage">{day.usage.runs} {day.usage.runs === 1 ? "Run" : "Runs"}</ReportLink> : "Usage", "tokens", "usage")}
        {tile("Est. cost", usage.amount, usage.partial ? "Partial · API list prices" : "API list prices", "cost", "usage")}
      </>}
    </section>
  );
}

export function Hourly({ hours, now, zone }: { hours: readonly Hour[]; now: number; zone: string }) {
  const counts = hours.map((hour) => hour.entries.length);
  const peak = Math.max(0, ...counts);
  const peakIndex = counts.indexOf(peak);
  const top = Math.max(2, Math.ceil(peak / 2) * 2);
  const active = hours.findIndex((hour) => hour.start > now);
  const current = active < 0 ? hours.length - 1 : active - 1;
  const fraction = (now - (hours[current]?.start ?? now)) / 3_600_000;
  const position = (current + fraction) / hours.length;
  return (
    <section className="td-panel td-hours" aria-label="Hourly completions">
      <div className="td-heading">
        <h2>Tasks completed by hour</h2>
        <ReportLink panel="done" className="td-go">All {hours.reduce((n, h) => n + h.entries.length, 0)}<Next /></ReportLink>
      </div>
      <div className="td-plot">
        {[top, top / 2, 0].map((value) => <span key={value} className="td-rule" style={{ bottom: `${100 * value / top}%` }}><small>{value}</small></span>)}
        {position >= 0 && position < 1 && <span className="td-now" style={{ left: `${position * 100}%` }}>
          <small className={position > 0.78 ? "td-before" : ""}>{formatHourMinute(new Date(now).toISOString(), zone)}</small>
        </span>}
        {hours.map(({ entries, label, start }, index) => {
          const count = entries.length;
          const readout = `${label} · ${count} done`;
          return (
            <div className="td-col" key={start}>
              {start <= now && (
                <ReportLink panel={`hour-${index}`} label={readout}>
                  <i style={{ height: `${100 * count / top}%` }}>
                    {peak > 0 && index === peakIndex && <b>{peak}</b>}
                  </i>
                  <span className="td-readout" aria-hidden="true">{readout}</span>
                </ReportLink>
              )}
              {index % 4 === 0 && <small className="td-date">{label.slice(0, 2)}</small>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function RequestCharts({ days }: { days: readonly ReportDay[] }) {
  const day = days.at(-1)!;
  return (
    <section className="td-panel td-requests" aria-label="Requests for you">
      <div className="td-heading">
        <h2>Requests for you</h2>
        <small>{formatDateKeyShort(days[0]!.date)} – {formatDateKeyShort(day.date)}</small>
        <ReportLink panel="requests" className="td-go">Details<Next /></ReportLink>
      </div>
      <div className="td-twins">
        <div>
          <ReportLink panel="requests"><small>Requests</small><strong>{day.asks ?? "—"}</strong></ReportLink>
          <Trend days={days} metric="asks" label="Requests" large />
        </div>
        <div>
          <ReportLink panel="requests"><small>Avg. wait</small><strong>{waitText(day.wait)}</strong></ReportLink>
          <Trend days={days} metric="wait" label="Average wait" large />
        </div>
      </div>
    </section>
  );
}
