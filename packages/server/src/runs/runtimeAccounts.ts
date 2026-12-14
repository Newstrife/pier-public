/**
 * The Claude accounts magpie keeps on a machine, listed and switched for the owner (protocol/runtimeAccounts.ts,
 * T-649). Pier never decides to switch and holds no credential: the machine's daemon runs magpie there and checks
 * where Claude Code's sign-in went with a new process of its own.
 *
 * Only the person Pier serves lists or switches: the accounts are theirs, and a switch changes the account every
 * Claude agent on the machine starts its next session on. An admin agent reads the account in use with the usage, as
 * before (runtimeUsage.ts), and nothing more.
 *
 * A switch the daemon checked (`switched`, from one account to another) ends the waits for a limit that the machine's
 * Claude account left (`credential_limits`), in the orchestrator's queue in the order the daemon's frames came: a
 * turn's end the daemon reported before the switch is settled first, and one after it from a session still on the old
 * account says so (`account_switched`) and touches no wait. The usage read of the old account is dropped, here and on
 * the page, and the next look reads the new one. `same`, a failure and `unknown` change nothing; an answer for a
 * request this server is not waiting for, such as one the daemon sends again after a reconnection, is ignored.
 */

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import {
  RUNTIME_ACCOUNT_TIMING,
  RUNTIME_ACCOUNTS_FEATURE,
  SWITCHABLE_RUNTIMES,
  type RuntimeAccountOutcome,
  type RuntimeAccountResultFrame,
  type RuntimeAccountsResponse,
  type RuntimeAccountSwitchBody,
  type ServerFrame,
} from "@pier/shared/protocol";

import { isOwner } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import type { DbPool } from "../db/client.ts";
import { runners } from "../db/schema.ts";
import { ForbiddenError, InvalidRequestError, RunnerNotFoundError, RunnerUnavailableError } from "../errors.ts";
import { isUuid } from "../ids.ts";

export interface RuntimeAccounts {
  list(actor: Actor, runnerId: string, runtime: string): Promise<RuntimeAccountsResponse>;
  switchTo(actor: Actor, runnerId: string, runtime: string, body: RuntimeAccountSwitchBody): Promise<RuntimeAccountsResponse>;
  /** A daemon's `runtime:account_result`. Called as the frame arrives, so that what it sets off is queued in order. */
  answered(runnerId: string, frame: RuntimeAccountResultFrame): void;
  ready(runnerId: string, features: readonly string[] | undefined): void;
  disconnected(runnerId: string): void;
}

const MESSAGES: Readonly<Record<RuntimeAccountOutcome, string | undefined>> = {
  listed: undefined,
  switched: "Claude Code is signed in to this account now. New Claude sessions on this computer use it; those already at work finish their turn on the account they began with.",
  same: "Claude Code was already signed in to this account. Nothing changed.",
  unknown_account: undefined,
  lapsed: undefined,
  unavailable: undefined,
  unsupported: undefined,
  failed: undefined,
  unknown: undefined,
};

const respond = (runnerId: string, runtime: string, frame: RuntimeAccountResultFrame): RuntimeAccountsResponse => {
  const message = MESSAGES[frame.outcome] ?? frame.reason;
  return { runner_id: runnerId, runtime, outcome: frame.outcome, accounts: frame.accounts ?? [], ...(message === undefined ? {} : { message }) };
};

interface Pending {
  readonly runnerId: string;
  readonly switching: boolean;
  readonly resolve: (frame: RuntimeAccountResultFrame) => void;
}

export function createRuntimeAccounts({
  db,
  send,
  onSwitched,
  waitMs = RUNTIME_ACCOUNT_TIMING.serverWaitMs,
}: {
  readonly db: DbPool;
  readonly send: (runnerId: string, frame: ServerFrame) => boolean;
  /**
   * The machine's runtime is signed in to another account now: the waits its old account left end, queued behind the
   * frames that came before. Returns when that is done.
   */
  readonly onSwitched: (runnerId: string, runtime: string) => Promise<void>;
  readonly waitMs?: number;
}): RuntimeAccounts {
  /** What each connected daemon said it understands. */
  const featuresOf = new Map<string, readonly string[]>();
  const pending = new Map<string, Pending>();
  /** One switch at a time on a machine; the daemon keeps to that too. */
  const switching = new Set<string>();

  const runnerNamed = async (actor: Actor, runnerId: string, runtime: string): Promise<{ readonly id: string; readonly name: string }> => {
    if (!isOwner(actor)) throw new ForbiddenError("Only the owner lists or switches a computer's accounts.");
    if (!SWITCHABLE_RUNTIMES.includes(runtime)) throw new InvalidRequestError(`Pier lists and switches the accounts of ${SWITCHABLE_RUNTIMES.join(", ")} only.`);
    const [row] = isUuid(runnerId)
      ? await db
          .select({ id: runners.id, name: runners.name })
          .from(runners)
          .where(eq(runners.id, runnerId.toLowerCase()))
      : [];
    if (row === undefined) throw new RunnerNotFoundError(runnerId);
    const features = featuresOf.get(row.id);
    if (features === undefined) throw new RunnerUnavailableError(`${row.name} is not connected.`);
    if (!features.includes(RUNTIME_ACCOUNTS_FEATURE)) {
      throw new RunnerUnavailableError(`The daemon on ${row.name} is older than this server and cannot switch accounts: update it.`);
    }
    return row;
  };

  const ask = (runner: { readonly id: string; readonly name: string }, runtime: string, switchTo: string | undefined): Promise<RuntimeAccountResultFrame> =>
    new Promise((resolve) => {
      const requestId = randomUUID();
      const gaveUp = (outcome: RuntimeAccountOutcome, reason: string): void => {
        pending.delete(requestId);
        resolve({ type: "runtime:account_result", request_id: requestId, runtime, outcome, reason });
      };
      const timer = setTimeout(() => {
        // A switch may have been made: say so. A list that did not come changed nothing.
        if (pending.has(requestId)) gaveUp(switchTo === undefined ? "unavailable" : "unknown", `The daemon on ${runner.name} did not answer in time.`);
      }, waitMs);
      timer.unref();
      pending.set(requestId, {
        runnerId: runner.id,
        switching: switchTo !== undefined,
        resolve: (frame) => {
          clearTimeout(timer);
          pending.delete(requestId);
          resolve(frame);
        },
      });
      const frame = { type: "runtime:account_request", request_id: requestId, runtime, ...(switchTo === undefined ? {} : { switch_to: switchTo }) } as const;
      if (!send(runner.id, frame)) {
        clearTimeout(timer);
        gaveUp("unavailable", `${runner.name} is not connected.`);
      }
    });

  return {
    async list(actor, runnerId, runtime) {
      const runner = await runnerNamed(actor, runnerId, runtime);
      return respond(runner.id, runtime, await ask(runner, runtime, undefined));
    },

    async switchTo(actor, runnerId, runtime, { account }) {
      const runner = await runnerNamed(actor, runnerId, runtime);
      if (switching.has(runner.id)) throw new RunnerUnavailableError(`${runner.name} is already switching accounts. Wait for it to finish.`);
      switching.add(runner.id);
      try {
        return respond(runner.id, runtime, await ask(runner, runtime, account));
      } finally {
        switching.delete(runner.id);
      }
    },

    answered(runnerId, frame) {
      const asked = pending.get(frame.request_id);
      if (asked === undefined || asked.runnerId !== runnerId) return;
      pending.delete(frame.request_id);
      if (!(asked.switching && frame.outcome === "switched")) return asked.resolve(frame);
      // Queued now, as the frame arrives: behind the turn ends that came before it, ahead of those after.
      onSwitched(runnerId, frame.runtime).then(
        () => asked.resolve(frame),
        (error: unknown) => {
          console.error(`Ending the limit waits of ${frame.runtime} on runner ${runnerId} after a switch failed:`, error);
          asked.resolve(frame);
        },
      );
    },

    ready(runnerId, features) {
      featuresOf.set(runnerId, features ?? []);
    },

    disconnected(runnerId) {
      featuresOf.delete(runnerId);
      // A switch is waited for still: the daemon sends its answer again when it reconnects, as it does a turn's end.
      for (const [requestId, asked] of pending) {
        if (asked.runnerId !== runnerId || asked.switching) continue;
        asked.resolve({
          type: "runtime:account_result",
          request_id: requestId,
          runtime: "claude",
          outcome: "unavailable",
          reason: "The computer disconnected before it answered.",
        });
      }
    },
  };
}
