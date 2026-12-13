import type { PushOutcomes } from "@pier/shared/protocol";

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What became of a person's notifications lately, on all their devices (`GET /api/push/outcomes`), in one sentence. */
export function pushOutcomeText({ days, counts }: PushOutcomes): string {
  return [
    `Last ${days} days, all devices: ${plural(counts.accepted, "notification")} accepted by the push service`,
    `${counts.refused} refused`,
    `${plural(counts.gone, "ended subscription")} removed`,
    `${counts.gave_up} given up after retries`,
    `${plural(counts.no_device, "time")} with no device to notify.`,
  ].join(", ");
}
