/**
 * Putting the sidebar in one's own order (T-421). Each conversation's place is `read_states.sidebar_position`, within
 * the section its row is in now: Pinned while pinned, otherwise Channels for a channel and Direct messages for a
 * direct message (a Doc shows only while pinned). Rows without a place follow those with one, in the section's
 * default order (Pinned by when they were pinned, Channels by name, Direct messages by handle). Pinning or unpinning
 * moves a row to the end of its new section. The lists that carry a place: `GET /api/channels`, `GET /api/docs`,
 * `GET /api/actors` (each row's `sidebar_position`).
 */

/** The sidebar sections the caller can put in their own order, each on its own: no row moves between them by it. */
export const SIDEBAR_SECTIONS = ["pinned", "channels", "dms"] as const;
export type SidebarSection = (typeof SIDEBAR_SECTIONS)[number];

/**
 * `PUT /api/sidebar/order`: puts the caller's sidebar section in this order. `targets` name its conversations as
 * the pin endpoint does (a conversation id, `#name`, `D-<number>`, `@handle`), first to last; each gets its index
 * as `sidebar_position`. One not in that section now (pinned or unpinned meanwhile, archived, unseen) is skipped;
 * rows of the section left out keep the place they had.
 */
export interface SidebarOrderBody {
  readonly section: SidebarSection;
  readonly targets: readonly string[];
}

export interface SidebarOrderResponse {
  readonly section: SidebarSection;
  /** The targets that were placed, in order, as the request named them. */
  readonly placed: readonly string[];
  /** The targets that were skipped, as the request named them. */
  readonly skipped: readonly string[];
}
