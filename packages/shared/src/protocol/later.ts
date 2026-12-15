/**
 * Later (T-687): a person puts off something waiting on them (a Task's question or approval, a message or a Doc
 * comment for them) by one of three spans. It leaves "Waiting on you" until then, or until something new there needs
 * them, and comes back with one Web Push. Only for oneself, only from the web app; the Task still waits on them.
 */

/** The spans one may choose, shortest first, with their length in seconds. */
export const LATER_CHOICES = { "1h": 3_600, "1d": 86_400, "1w": 604_800 } as const;
export type LaterChoice = keyof typeof LATER_CHOICES;
export const LATER_CHOICE_KEYS = Object.keys(LATER_CHOICES) as readonly LaterChoice[];

/**
 * `PUT /api/inbox/later/:conversationId`: put off what waits on the caller there, as they saw it. `waiting_event_id`
 * is the question of the Task they saw (`TaskDto.waiting_event_id`), `seq` the newest message that needed them they
 * saw (`InboxEntry.needs_me_message.seq`). Anything newer refuses the request, so a card on screen never hides what
 * came after it.
 */
export interface SetLaterBody {
  readonly for: LaterChoice;
  readonly waiting_event_id?: string | null | undefined;
  readonly seq?: number | null | undefined;
}

/** What `PUT` and `DELETE /api/inbox/later/:conversationId` answer: until when it is put off, or null once back. */
export interface LaterResponse {
  readonly conversation_id: string;
  readonly later_until: string | null;
}
