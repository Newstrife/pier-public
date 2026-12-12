/**
 * Saved messages (T-410): what the signed-in reader keeps to come back to, shown in the web page's Saved. Saving
 * the root message of a thread saves the thread. Only for oneself: nobody else sees what one saved.
 */

import type { ConversationDto, MessageDto } from "./index.ts";

/** `POST /api/saved`: save a message the caller can see. Saving it again keeps the first save. */
export interface SaveMessageBody {
  readonly message_id: string;
}

/** One save, as `POST /api/saved` returns it. */
export interface SavedRef {
  /** The save's own id: `DELETE /api/saved/:id` removes it, even once its message is gone or out of sight. */
  readonly id: string;
  readonly message_id: string;
  readonly saved_at: string;
}

/** `DELETE /api/saved/:id`: removes the caller's save; removing one already gone is not an error. */
export interface UnsaveResponse {
  readonly id: string;
  readonly removed: boolean;
}

/** `GET /api/saved/ids`: every message the caller saved and can see, by message id, with the save's id. */
export interface SavedIdsResponse {
  readonly saved: Readonly<Record<string, string>>;
}

/**
 * One row of `GET /api/saved`. `conversation` and `message` are absent when the message was deleted or the
 * caller can no longer see it: the row is then shown as no longer visible, and can only be removed.
 */
export interface SavedItem {
  readonly id: string;
  readonly saved_at: string;
  readonly conversation?: ConversationDto | undefined;
  readonly message?: MessageDto | undefined;
}

/** At most this many saves come in one page of `GET /api/saved`. */
export const SAVED_PAGE_SIZE = 50;

/** `GET /api/saved[?before=<cursor>]`: the caller's saves, the newest first. */
export interface SavedListResponse {
  readonly items: readonly SavedItem[];
  /** Pass as `before` for the next page; absent on the last page. */
  readonly next_cursor?: string | undefined;
}
