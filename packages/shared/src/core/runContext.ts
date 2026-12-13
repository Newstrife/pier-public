/**
 * The frames by which the server asks a daemon what Runs' transcripts record: by part (`run:context_request`), and
 * which MCP tools they called (`run:mcp_request`, T-603).
 */

import { z } from "zod";

import { CONTEXT_INPUT_PARTS, RUN_CONTEXT_LIMITS, RUN_MCP_LIMITS } from "../protocol/index.ts";

const chars = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Characters by part of one input, or of all a Run's inputs. */
export const contextInputPartsSchema = z.partialRecord(z.enum(CONTEXT_INPUT_PARTS), chars);

const runContextPartsSchema = z.object({
  input: contextInputPartsSchema,
  tool_output: z.array(z.object({ tool: z.string().max(500), calls: chars, chars })).max(RUN_CONTEXT_LIMITS.tools + 1),
  text: chars,
  reasoning: chars,
  sub_agents: chars,
  compactions: chars,
  partial: z.boolean(),
});

const requestId = z.string().min(1).max(100);

export const runContextRequestSchema = z.object({
  type: z.literal("run:context_request"),
  request_id: requestId,
  run_ids: z.array(z.uuid()).max(RUN_CONTEXT_LIMITS.runs),
});

export const runContextFrameSchema = z.object({
  type: z.literal("run:context"),
  request_id: requestId,
  runs: z.array(z.object({ run_id: z.uuid(), parts: runContextPartsSchema })).max(RUN_CONTEXT_LIMITS.runs),
});

const name = z.string().min(1).max(RUN_MCP_LIMITS.nameLength);

export const runMcpRequestSchema = z.object({
  type: z.literal("run:mcp_request"),
  request_id: requestId,
  run_ids: z.array(z.uuid()).max(RUN_MCP_LIMITS.runs),
});

export const runMcpFrameSchema = z.object({
  type: z.literal("run:mcp"),
  request_id: requestId,
  runs: z
    .array(
      z.object({
        run_id: z.uuid(),
        calls: z.array(z.object({ server: name, tool: name, calls: chars, last_at: z.string().max(40) })).max(RUN_MCP_LIMITS.calls),
        unmarked: chars,
        partial: z.boolean(),
      }),
    )
    .max(RUN_MCP_LIMITS.runs),
});
