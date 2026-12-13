export interface PushSettings {
  readonly publicKey: string;
  readonly subscription: { readonly preview: boolean; readonly endpoint: string } | null;
}

export interface PushRegistration {
  readonly preview: boolean;
  readonly subscription: {
    readonly endpoint: string;
    readonly keys: { readonly p256dh: string; readonly auth: string };
    readonly expirationTime?: number | null | undefined;
  };
}

/**
 * Where a push about a message leads: the message by its conversation's id and `conv_seq` (so a renamed channel still
 * leads to it), or the comment on a Doc (`D-n`, comment number) that is for the recipient.
 */
export type PushOpen =
  | { readonly kind: "message"; readonly conversation: string; readonly seq: number }
  | { readonly kind: "doc_comment"; readonly doc: string; readonly comment: number };

/**
 * One Web Push. A Task's question carries `ref` (`T-n`), as service workers from before `open` existed expect;
 * a message carries `open` instead (docs/DESIGN.md §4.7).
 */
export interface PierPush {
  readonly installation: string;
  readonly actorId: string;
  readonly ref?: string;
  readonly open?: PushOpen;
  readonly badge: number;
  readonly title: string;
  readonly body?: string;
}

/**
 * How a Web Push for a person ended, counted per day for 30 days (docs/DESIGN.md §4.7): `accepted` and `refused` are
 * what the push service answered (one final answer per push and device, after any retries); `gone`, a subscription it
 * said no longer exists, deleted; `gave_up`, retries used up; `no_device`, an event that would have pushed while the
 * person had no device to push to.
 */
export const PUSH_OUTCOMES = ["accepted", "refused", "gone", "gave_up", "no_device"] as const;
export type PushOutcome = (typeof PUSH_OUTCOMES)[number];

/** `GET /api/push/outcomes`: the signed-in person's pushes over the last `days` days, on all their devices. */
export interface PushOutcomes {
  readonly days: number;
  readonly counts: Readonly<Record<PushOutcome, number>>;
}
