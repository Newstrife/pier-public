/**
 * Lists the Claude accounts magpie keeps on this machine, and switches Claude Code's sign-in to one of them, as the
 * server asks for its owner (protocol/runtimeAccounts.ts, T-649). Pier holds no credential: magpie moves Claude
 * Code's own sign-in, and a new `claude auth status` process checks where it went.
 *
 * A switch runs in the login gate (loginGate.ts): no Claude session is opened while it is under way, and the
 * generation moves on whenever the sign-in may have changed, before the answer is sent, so that a turn's end the
 * server hears after the answer is marked when its session is on the account it was opened with.
 *
 * magpie may wait on a keychain prompt nobody answers (a locked keychain: about 15 s, then it gives up); each step is
 * given `RUNTIME_ACCOUNT_TIMING.stepTimeoutMs`.
 */

import { execFile } from "node:child_process";

import {
  RUNTIME_ACCOUNT_LIMITS,
  RUNTIME_ACCOUNT_TIMING,
  SWITCHABLE_RUNTIMES,
  type RuntimeAccountDto,
  type RuntimeAccountRequestFrame,
  type RuntimeAccountResultFrame,
} from "@pier/shared/protocol";

import type { LoginGate } from "./loginGate.ts";

export interface Finished {
  /** Null when the program could not be started, or was stopped for taking too long. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  /** The program is not installed. */
  readonly missing: boolean;
}

/** Runs a program. Tests give one of their own. */
export type Exec = (file: string, args: readonly string[], timeoutMs: number) => Promise<Finished>;

export const execProgram: Exec = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(file, [...args], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : null;
      resolve({ code, stdout, stderr, timedOut: error !== null && error.killed === true, missing: error !== null && error.code === "ENOENT" });
    });
  });

type Answer = Omit<RuntimeAccountResultFrame, "type" | "request_id" | "runtime">;

const MAGPIE_MISSING = "magpie is not installed on this computer, so Pier cannot list or switch its Claude accounts.";

const clip = (text: string, limit: number): string => text.trim().slice(0, limit);
/** The last line a program said, as the reason it gives. */
const lastWords = ({ stderr, stdout }: Finished): string =>
  clip((stderr.trim() || stdout.trim()).split("\n").filter((line) => line.trim() !== "").at(-1) ?? "", RUNTIME_ACCOUNT_LIMITS.reason);

/** magpie's rows (`magpie accounts claude --json`): `user` is the email, then " · " and the organization where there is one. */
export function accountsOf(stdout: string): readonly RuntimeAccountDto[] | undefined {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(rows)) return undefined;
  const accounts: RuntimeAccountDto[] = [];
  for (const row of rows as unknown[]) {
    if (typeof row !== "object" || row === null) continue;
    const { agent, user, alias, plan, active, lapsed } = row as Record<string, unknown>;
    if (agent !== undefined && agent !== "claude") continue;
    if (typeof user !== "string" || user.trim() === "" || user.length > RUNTIME_ACCOUNT_LIMITS.id) continue;
    const [email = "", ...rest] = user.split(" · ");
    const organization = rest.join(" · ").trim();
    accounts.push({
      id: user.trim(),
      email: email.trim(),
      ...(organization === "" ? {} : { organization: clip(organization, RUNTIME_ACCOUNT_LIMITS.text) }),
      ...(typeof alias === "string" && alias.trim() !== "" ? { alias: clip(alias, RUNTIME_ACCOUNT_LIMITS.text) } : {}),
      ...(typeof plan === "string" && plan.trim() !== "" ? { plan: clip(plan, RUNTIME_ACCOUNT_LIMITS.text) } : {}),
      active: active === true,
      ...(typeof lapsed === "string" && lapsed.trim() !== "" ? { lapsed: true } : {}),
    });
    if (accounts.length === RUNTIME_ACCOUNT_LIMITS.accounts) break;
  }
  return accounts;
}

/** Who `claude auth status --json` says Claude Code is signed in to, or undefined when it gave no answer. */
export function signedInAs(stdout: string): { readonly email?: string; readonly organization?: string } | undefined {
  let status: unknown;
  try {
    status = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (typeof status !== "object" || status === null) return undefined;
  const { loggedIn, email, orgName } = status as Record<string, unknown>;
  if (loggedIn !== true) return loggedIn === false ? {} : undefined;
  return {
    ...(typeof email === "string" ? { email: email.trim() } : {}),
    ...(typeof orgName === "string" ? { organization: orgName.trim() } : {}),
  };
}

const sameText = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();

export interface RuntimeAccounts {
  /** Answers a `runtime:account_request`: one switch at a time, each in the login gate. */
  answer(frame: RuntimeAccountRequestFrame, send: (frame: RuntimeAccountResultFrame) => void): Promise<void>;
}

export function createRuntimeAccounts({
  gate,
  exec = execProgram,
  magpie = "magpie",
  claude = "claude",
  stepTimeoutMs = RUNTIME_ACCOUNT_TIMING.stepTimeoutMs,
}: {
  /** Claude's login gate, shared with the sessions it opens. */
  readonly gate: LoginGate;
  readonly exec?: Exec;
  readonly magpie?: string;
  readonly claude?: string;
  readonly stepTimeoutMs?: number;
}): RuntimeAccounts {
  const list = async (): Promise<Answer> => {
    const listed = await exec(magpie, ["accounts", "claude", "--json"], stepTimeoutMs);
    if (listed.missing) return { outcome: "unavailable", reason: MAGPIE_MISSING };
    if (listed.code !== 0) {
      return { outcome: "unavailable", reason: clip(`magpie did not list the accounts${listed.timedOut ? " in time" : ""}. ${lastWords(listed)}`, RUNTIME_ACCOUNT_LIMITS.reason) };
    }
    const accounts = accountsOf(listed.stdout);
    if (accounts === undefined) return { outcome: "unavailable", reason: "magpie's list of accounts could not be read. Its version may be one Pier does not know." };
    return { outcome: "listed", accounts };
  };

  /** Switches to `wanted`, moving the generation on once the sign-in may have changed. */
  const switchTo = async (wanted: string, moved: () => void): Promise<Answer> => {
    const listed = await list();
    if (listed.outcome !== "listed" || listed.accounts === undefined) return listed;
    const { accounts } = listed;
    const target = accounts.find((account) => sameText(account.id, wanted));
    if (target === undefined) return { outcome: "unknown_account", accounts, reason: "magpie keeps no such Claude account on this computer." };
    if (target.active) return { outcome: "same", accounts };
    if (target.lapsed === true) {
      return { outcome: "lapsed", accounts, reason: "This account's sign-in has lapsed. Sign in to it again in magpie on this computer first." };
    }
    const from = accounts.find((account) => account.active)?.id;

    const switched = await exec(magpie, ["accounts", "switch", "claude", target.id], stepTimeoutMs);
    if (switched.missing) return { outcome: "unavailable", accounts, reason: MAGPIE_MISSING };
    if (switched.timedOut) {
      moved();
      return { outcome: "unknown", accounts, reason: "magpie did not finish switching in time. Look at the list again to see which account Claude Code is on." };
    }
    if (switched.code !== 0) {
      return { outcome: "failed", accounts, reason: clip(`magpie did not switch: ${lastWords(switched)}`, RUNTIME_ACCOUNT_LIMITS.reason) };
    }
    // From here Claude Code's sign-in is another, whatever the check below finds.
    moved();
    const after = accounts.map((account) => ({ ...account, active: account.id === target.id }));
    const status = await exec(claude, ["auth", "status", "--json"], stepTimeoutMs);
    const now = status.code === 0 || status.code === 1 ? signedInAs(status.stdout) : undefined;
    if (now === undefined) {
      return { outcome: "unknown", accounts: after, reason: "magpie switched, but Claude Code did not say which account it is signed in to now." };
    }
    if (!sameText(now.email, target.email) || (target.organization !== undefined && !sameText(now.organization, target.organization))) {
      const who = now.email === undefined ? "no account" : [now.email, now.organization].filter((part) => part !== undefined).join(" · ");
      return { outcome: "unknown", accounts, reason: clip(`magpie switched, but Claude Code says it is signed in to ${who}.`, RUNTIME_ACCOUNT_LIMITS.reason) };
    }
    return { outcome: "switched", accounts: after, ...(from === undefined ? {} : { from }) };
  };

  return {
    async answer(frame, send) {
      const reply = (answer: Answer): void => send({ type: "runtime:account_result", request_id: frame.request_id, runtime: frame.runtime, ...answer });
      if (!SWITCHABLE_RUNTIMES.includes(frame.runtime)) {
        return reply({ outcome: "unsupported", reason: `Pier lists and switches the accounts of ${SWITCHABLE_RUNTIMES.join(", ")} only.` });
      }
      if (frame.switch_to === undefined) return reply(await list());
      const wanted = frame.switch_to;
      // Told inside the gate: no session opens between the generation moving on and the server hearing why.
      await gate.switch(async (moved) => {
        let answer: Answer;
        try {
          answer = await switchTo(wanted, moved);
        } catch (error) {
          moved();
          answer = { outcome: "unknown", reason: clip(error instanceof Error ? error.message : String(error), RUNTIME_ACCOUNT_LIMITS.reason) };
        }
        reply(answer);
      });
    },
  };
}
