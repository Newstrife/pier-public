import { useState } from "react";

import type { RunnerDto, RuntimeAccountDto, RuntimeAccountsResponse } from "@pier/shared/protocol";

import { runtimeName } from "../agents/agentDetails.ts";
import { accountLabel, accountsSay } from "../agents/runtimeAccounts.ts";
import { ALERT, CHIP, OUTLINE_BUTTON, PRIMARY_BUTTON, QUIET_BUTTON, TONE } from "./bits.tsx";
import { messageOf, useSession } from "./session.ts";

const NOTE = "text-xs text-ink-500 dark:text-ink-400";

/**
 * For the owner: the accounts magpie keeps for the runtime on this computer, read from the computer when asked, and
 * switching to another (T-649). `onSwitched` is told once the runtime is signed in to another account.
 */
export function RuntimeAccounts({ runner, runtime, onSwitched }: { readonly runner: RunnerDto; readonly runtime: string; onSwitched(): void }) {
  const { api } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"listing" | "switching" | undefined>(undefined);
  const [answer, setAnswer] = useState<RuntimeAccountsResponse | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState<RuntimeAccountDto | undefined>(undefined);
  const name = runtimeName(runtime);

  const list = async (): Promise<void> => {
    setOpen(true);
    setBusy("listing");
    setFailure(undefined);
    setChosen(undefined);
    try {
      setAnswer(await api.runtimeAccounts(runner.id, runtime));
    } catch (error) {
      setFailure(messageOf(error));
    } finally {
      setBusy(undefined);
    }
  };

  const switchTo = async (account: RuntimeAccountDto): Promise<void> => {
    setBusy("switching");
    setFailure(undefined);
    try {
      const result = await api.switchRuntimeAccount(runner.id, runtime, account.id);
      setAnswer(result);
      setChosen(undefined);
      if (result.outcome === "switched") onSwitched();
    } catch (error) {
      setFailure(messageOf(error));
    } finally {
      setBusy(undefined);
    }
  };

  if (!open) {
    return (
      <button type="button" className={`${QUIET_BUTTON} -ml-1.5 mt-1 text-xs`} onClick={() => void list()} disabled={!runner.online}>
        Switch account
      </button>
    );
  }
  const accounts = answer?.accounts ?? [];
  const said = answer === undefined ? undefined : accountsSay(answer);
  return (
    <section aria-label={`${name} accounts`} className="mt-2 rounded-md bg-ink-50 p-2.5 ring-1 ring-ink-200 ring-inset dark:bg-ink-900/60 dark:ring-ink-800">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Accounts on {runner.name}</p>
        <button type="button" className={`${QUIET_BUTTON} -my-1 text-xs`} onClick={() => setOpen(false)} disabled={busy === "switching"}>
          Close
        </button>
      </div>
      {busy === "listing" && <p className={`mt-1 ${NOTE}`}>Asking magpie on {runner.name}…</p>}
      {failure !== undefined && <p className={`mt-1 ${ALERT}`}>{failure}</p>}
      {said !== undefined && (
        <p role="status" className={`mt-1 text-sm break-words ${said.tone === "fine" ? "text-ink-700 dark:text-ink-300" : "text-amber-800 dark:text-amber-300"}`}>
          {said.text}
        </p>
      )}
      {accounts.length > 0 && (
        <ul className="mt-2 space-y-1">
          {accounts.map((account) => (
            <li key={account.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="min-w-0 wrap-anywhere">{accountLabel(account)}</span>
              {account.plan !== undefined && <span className={`${CHIP} ${TONE.neutral}`}>{account.plan}</span>}
              {account.active ? (
                <span className={`${CHIP} ${TONE.emerald}`}>In use</span>
              ) : account.lapsed === true ? (
                <span className={`${CHIP} ${TONE.amber}`}>Sign-in lapsed</span>
              ) : (
                <button type="button" className={`${OUTLINE_BUTTON} ml-auto px-2 py-0.5 text-xs`} onClick={() => setChosen(account)} disabled={busy !== undefined}>
                  Use
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {chosen !== undefined && (
        <div className="mt-2 border-t border-ink-200 pt-2 dark:border-ink-800">
          <p className="text-sm break-words">
            Switch {name} on {runner.name} to {accountLabel(chosen)}? Every {name} agent on this computer starts its next session on it, and
            conversations begun on the account in use go on there. Sessions at work finish their turn first.
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={PRIMARY_BUTTON} onClick={() => void switchTo(chosen)} disabled={busy !== undefined}>
              {busy === "switching" ? "Switching…" : "Switch"}
            </button>
            <button type="button" className={QUIET_BUTTON} onClick={() => setChosen(undefined)} disabled={busy === "switching"}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
