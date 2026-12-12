/** Validation of putting the sidebar in one's own order (protocol/sidebar.ts); `@pier/shared/core` exports it with the rest. */

import { z } from "zod";

import { SIDEBAR_SECTIONS, type SidebarOrderBody } from "../protocol/index.ts";

/** A sidebar section holds the caller's channels, Docs or direct messages: a few hundred at most. */
export const sidebarOrderBodySchema: z.ZodType<SidebarOrderBody, unknown> = z.strictObject({
  section: z.enum(SIDEBAR_SECTIONS),
  targets: z.array(z.string().trim().min(1).max(200)).max(1000),
});
