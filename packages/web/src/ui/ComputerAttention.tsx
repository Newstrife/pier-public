import type { ComputerAttention } from "../manage/computerSummary.ts";
import type { summarizeComputerSlotGroups } from "../manage/manageView.ts";
import { limitNote } from "../agents/agentDetails.ts";
import { CHIP, formatTime, RuntimeIcon, TONE } from "./bits.tsx";

export function Warning() {
  return (
    <svg aria-hidden="true" className="size-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
      <path d="M1.7 12.3 7 2.5a1.1 1.1 0 0 1 2 0l5.3 9.8a1 1 0 0 1-.9 1.6H2.6a1 1 0 0 1-.9-1.6ZM8 6v3m0 2.3v.1" />
    </svg>
  );
}

/**
 * What on a computer needs the owner's hand, as one row of chips: the same in the list and in its details, so the
 * cards can keep their readings quiet. Nothing when all is well.
 */
export function AttentionChips({
  name,
  items,
  slots,
  className,
}: {
  readonly name: string;
  readonly items: readonly ComputerAttention[];
  readonly slots: Pick<ReturnType<typeof summarizeComputerSlotGroups>, "overCap" | "limits">;
  readonly className: string;
}) {
  if (items.length === 0 && !slots.overCap && slots.limits.length === 0) return null;
  return (
    <ul className={className} aria-label={`Needs attention on ${name}`}>
      {items.map((item) => (
        <li key={item.key} className={`${CHIP} gap-1 ${TONE[item.tone]}`} title={item.title}>
          {item.tone === "neutral" ? <span aria-hidden="true">↑</span> : <Warning />}
          {item.text}
        </li>
      ))}
      {slots.overCap && <li className={`${CHIP} ${TONE.amber}`}>Over lowered cap</li>}
      {slots.limits.map(({ runtime, runtimeLabel, limit }) => (
        <li key={runtime ?? "__none__"} className={`${CHIP} gap-1 ${TONE.amber}`} title={limitNote(limit, (iso) => formatTime(iso))}>
          <RuntimeIcon runtime={limit.runtime} className="size-3.5" />
          <span>
            {runtimeLabel} {limit.failure === "rate_limited" ? "rate limited" : "usage limit"} until {formatTime(limit.until)}
          </span>
        </li>
      ))}
    </ul>
  );
}
