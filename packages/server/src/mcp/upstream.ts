/**
 * Calls a remote MCP server for the Pier server (docs/DESIGN.md §4.5 item 6; T-602), over MCP's HTTP transport.
 *
 * Each use is its own short exchange: `initialize`, the `initialized` notification, one request, and the end of the
 * session if upstream opened one. Nothing is kept between calls, so a server restart or a second server process
 * changes nothing. The host is the connection's and no redirect is followed, so the credential is sent nowhere else.
 * An answer may come as JSON or as an event stream; either is read whole, up to a size, before anything is returned.
 */

import type { McpConnection } from "./connections.ts";

/** A tool as upstream describes it: passed on as it came, read here only for its name. */
export type McpUpstreamTool = { readonly name: string } & Readonly<Record<string, unknown>>;

export interface McpUpstream {
  listTools(connection: McpConnection): Promise<readonly McpUpstreamTool[]>;
  /** The result of `tools/call` as upstream gave it. */
  callTool(connection: McpConnection, name: string, args: Readonly<Record<string, unknown>> | undefined): Promise<unknown>;
}

/** Upstream could not be reached, or did not answer as MCP. Its message never carries the credential or an answer's body. */
export class McpUpstreamError extends Error {
  override readonly name = "McpUpstreamError";
}

/** Upstream answered the request with a JSON-RPC error, which is passed on. */
export class McpUpstreamRpcError extends Error {
  override readonly name = "McpUpstreamRpcError";
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** The version of MCP this server speaks to upstream. */
const UPSTREAM_PROTOCOL_VERSION = "2025-06-18";
const MAX_LIST_PAGES = 10;
const MAX_ERROR_CHARS = 300;

export interface McpUpstreamOptions {
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxAnswerBytes?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON-RPC message that answers `id`, if this text is one: a JSON body, or the `data:` lines of one event. */
function answerOf(text: string, id: number): Record<string, unknown> | undefined {
  if (text.trim() === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) && parsed.id === id ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const dataOf = (event: string): string =>
  event
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");

export function httpMcpUpstream(options: McpUpstreamOptions = {}): McpUpstream {
  const send = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxAnswerBytes = options.maxAnswerBytes ?? 4 * 1024 * 1024;

  /**
   * The answer to `id` in a response. A stream is read event by event and left as soon as the answer has come:
   * upstream may keep it open afterwards. Either way no more than `maxAnswerBytes` is read.
   */
  async function readAnswer(response: Response, title: string, method: string, id: number): Promise<Record<string, unknown> | undefined> {
    const reader = response.body?.getReader();
    if (reader === undefined) return undefined;
    const streamed = (response.headers.get("content-type") ?? "").includes("text/event-stream");
    const decoder = new TextDecoder();
    let pending = "";
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxAnswerBytes) throw new McpUpstreamError(`${title}'s answer is larger than ${maxAnswerBytes} bytes. Ask for less at a time.`);
        pending += decoder.decode(value, { stream: true });
        if (!streamed) continue;
        for (let end = /\r?\n\r?\n/.exec(pending); end !== null; end = /\r?\n\r?\n/.exec(pending)) {
          const answer = answerOf(dataOf(pending.slice(0, end.index)), id);
          if (answer !== undefined) return answer;
          pending = pending.slice(end.index + end[0].length);
        }
      }
      return answerOf(streamed ? dataOf(pending) : pending, id);
    } catch (error) {
      if (error instanceof McpUpstreamError) throw error;
      // Cut off or out of time. Named by its class only, as a failure to reach it is.
      throw new McpUpstreamError(`${title} did not finish its answer to ${method} (${error instanceof Error ? error.name : "error"}).`);
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }

  async function exchange<T>(connection: McpConnection, use: (request: (method: string, params?: unknown) => Promise<unknown>) => Promise<T>): Promise<T> {
    const signal = AbortSignal.timeout(timeoutMs);
    let session: string | undefined;
    let version: string | undefined;
    let nextId = 1;

    const post = async (body: Record<string, unknown>): Promise<Response> => {
      try {
        return await send(connection.url, {
          method: "POST",
          redirect: "error",
          signal,
          headers: {
            authorization: connection.authorization,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...(version === undefined ? {} : { "mcp-protocol-version": version }),
            ...(session === undefined ? {} : { "mcp-session-id": session }),
          },
          body: JSON.stringify(body),
        });
      } catch (error) {
        // The cause is named by its class only: a fetch error's message can carry the address it was sent to.
        throw new McpUpstreamError(`${connection.title} could not be reached (${error instanceof Error ? error.name : "error"}).`);
      }
    };

    const request = async (method: string, params?: unknown): Promise<unknown> => {
      const id = nextId++;
      const response = await post({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new McpUpstreamError(`${connection.title} answered ${method} with HTTP ${response.status}.`);
      }
      const answer = await readAnswer(response, connection.title, method, id);
      if (answer === undefined) throw new McpUpstreamError(`${connection.title} gave no answer to ${method}.`);
      if (isRecord(answer.error)) {
        const code = typeof answer.error.code === "number" ? answer.error.code : -32603;
        const message = typeof answer.error.message === "string" ? answer.error.message : "The request failed.";
        throw new McpUpstreamRpcError(code, message.slice(0, MAX_ERROR_CHARS));
      }
      if (method === "initialize") {
        session = response.headers.get("mcp-session-id") ?? undefined;
        version = isRecord(answer.result) && typeof answer.result.protocolVersion === "string" ? answer.result.protocolVersion : UPSTREAM_PROTOCOL_VERSION;
      }
      return answer.result;
    };

    try {
      await request("initialize", { protocolVersion: UPSTREAM_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "pier", version: "1" } });
      const noted = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
      await noted.body?.cancel().catch(() => undefined);
      return await use(request);
    } finally {
      if (session !== undefined) {
        // Best effort: a session left open upstream runs out by itself.
        await send(connection.url, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(5_000), headers: { authorization: connection.authorization, "mcp-session-id": session } })
          .then((response) => response.body?.cancel())
          .catch(() => undefined);
      }
    }
  }

  return {
    listTools: (connection) =>
      exchange(connection, async (request) => {
        const tools: McpUpstreamTool[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
          const result = await request("tools/list", cursor === undefined ? undefined : { cursor });
          if (!isRecord(result) || !Array.isArray(result.tools)) throw new McpUpstreamError(`${connection.title} did not list its tools.`);
          for (const tool of result.tools) if (isRecord(tool) && typeof tool.name === "string") tools.push(tool as McpUpstreamTool);
          if (typeof result.nextCursor !== "string" || result.nextCursor === "") break;
          cursor = result.nextCursor;
        }
        return tools;
      }),
    callTool: (connection, name, args) => exchange(connection, (request) => request("tools/call", { name, ...(args === undefined ? {} : { arguments: args }) })),
  };
}
