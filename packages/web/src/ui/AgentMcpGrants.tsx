import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { McpGrantDto, McpGrantsResponse } from "@pier/shared/protocol";

import { accountOf, mcpGrantsView, revokeWarning, whereOf } from "../agents/mcpGrants.ts";
import { hashForBoard } from "../routes.ts";
import { ALERT, DANGER_BUTTON, formatTime, LINK, PRESSED_BUTTON, QUIET_BUTTON } from "./bits.tsx";
import { messageOf, useMcpGrants, useSession } from "./session.ts";

const SECTION_HEADING = "text-xs font-semibold tracking-wide text-ink-500 uppercase dark:text-ink-400";
const NOTE = "text-xs leading-relaxed text-ink-500 dark:text-ink-400";
const CARD = "mt-2.5 rounded-xl border border-ink-200 bg-white text-sm dark:border-ink-800 dark:bg-ink-950/60";

/**
 * The `Remote MCP grants` section of Agent Details (T-602): what the owner let this agent call of a remote MCP server
 * the Pier server calls for it, and the button that ends a grant. For the owner, who alone reads every agent's grants
 * and revokes. Not shown while no such server is set up and the agent holds nothing.
 */
export function AgentMcpGrants({ handle }: { readonly handle: string }) {
  const { me } = useSession();
  const owner = me.kind === "human" && me.role === "owner";
  const query = useMcpGrants(owner);
  if (!owner || query.data === undefined) return null;
  const view = mcpGrantsView(query.data, handle);
  if (view.kind === "hidden") return null;

  return (
    <section aria-label="Remote MCP grants" className="px-4 py-4">
      <h2 className={SECTION_HEADING}>Remote MCP grants</h2>
      {view.kind === "none" ? (
        <p className={`${CARD} px-3 py-3 text-ink-500 dark:text-ink-400`}>
          None. It asks for one in a Task it has, with <span className="font-mono text-[13px]">pier mcp request</span>, and you approve it there.
        </p>
      ) : (
        <ul className={`${CARD} divide-y divide-ink-100 overflow-hidden dark:divide-ink-800/80`}>
          {view.grants.map((grant) => (
            <GrantRow key={grant.id} grant={grant} handle={handle} response={query.data} />
          ))}
        </ul>
      )}
    </section>
  );
}

function GrantRow({ grant, handle, response }: { readonly grant: McpGrantDto; readonly handle: string; readonly response: McpGrantsResponse }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  const revoke = (): void => {
    setBusy(true);
    setProblem(undefined);
    api
      .revokeMcpGrant({ agent: handle, connection: grant.connection, ...(grant.scope === "task" && grant.task !== null ? { task: grant.task } : {}) })
      .then(
        () => void queries.invalidateQueries({ queryKey: ["mcp-grants"] }),
        (error: unknown) => setProblem(messageOf(error)),
      )
      .finally(() => setBusy(false));
  };
  // A Task's grant is ended by naming its Task: one the owner cannot see cannot be named here.
  const revocable = grant.scope === "agent" || grant.task !== null;

  return (
    <li data-mcp-grant={grant.id} className="space-y-1.5 px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium text-ink-900 dark:text-ink-100">{accountOf(grant, response)}</span>
        {revocable && (
          <button
            type="button"
            aria-expanded={confirming}
            className={confirming ? PRESSED_BUTTON : QUIET_BUTTON}
            disabled={busy}
            onClick={() => {
              setProblem(undefined);
              setConfirming((open) => !open);
            }}
          >
            Revoke…
          </button>
        )}
      </div>
      <p className={NOTE}>
        {grant.scope === "task" && grant.task !== null ? (
          <>
            In{" "}
            <a className={LINK} href={hashForBoard(grant.task)}>
              {grant.task}
            </a>
          </>
        ) : (
          whereOf(grant)
        )}
        {" · until "}
        {formatTime(grant.expires_at)} · approved by @{grant.approved_by}
      </p>
      <p className="font-mono text-xs break-words text-ink-800 dark:text-ink-200">{grant.tools.join(", ")}</p>
      {confirming && (
        <div className="space-y-2 rounded-lg bg-ink-50 p-2.5 ring-1 ring-ink-200 ring-inset dark:bg-ink-900/60 dark:ring-ink-800">
          <p className="text-xs leading-relaxed text-ink-700 dark:text-ink-300">{revokeWarning(grant, handle)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={DANGER_BUTTON} disabled={busy} onClick={revoke}>
              {busy ? "Revoking…" : "Revoke"}
            </button>
            <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={() => setConfirming(false)}>
              Keep
            </button>
          </div>
        </div>
      )}
      {problem !== undefined && (
        <p role="alert" className={ALERT}>
          {problem}
        </p>
      )}
    </li>
  );
}
