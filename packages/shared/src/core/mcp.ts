/** Schemas for what the server calls remote MCP servers with (protocol `mcp.ts`). */

import { z } from "zod";

import { MCP_CONNECTIONS, MCP_LIMITS, type RevokeMcpGrantBody } from "../protocol/index.ts";

/** The `grant_mcp` kind of `UpdateTaskBody.waiting_action`. */
export const grantMcpAction = z.strictObject({
  kind: z.literal("grant_mcp"),
  connection: z.enum(MCP_CONNECTIONS),
  tools: z.array(z.string().trim().min(1).max(MCP_LIMITS.toolName)).min(1).max(MCP_LIMITS.tools),
  for_agent: z.boolean().optional(),
});

export const revokeMcpGrantBodySchema: z.ZodType<RevokeMcpGrantBody> = z.strictObject({
  agent: z.string().min(1).max(40),
  connection: z.enum(MCP_CONNECTIONS),
  task: z.string().min(1).max(40).optional(),
});
