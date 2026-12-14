/** How a computer's runtime accounts and the outcome of a switch are told on the page (ui/RuntimeAccounts.tsx, T-649). */

import type { RuntimeAccountDto, RuntimeAccountsResponse } from "@pier/shared/protocol";

/** The name the owner gave it first, then the email and organization. */
export function accountLabel(account: RuntimeAccountDto): string {
  const who = account.organization === undefined ? account.email : `${account.email} · ${account.organization}`;
  return account.alias === undefined || account.alias === account.email ? who : `${account.alias} (${who})`;
}

/** What to say of an answer, if anything: a switch that went through reads as fine, anything else as a warning. */
export function accountsSay(answer: RuntimeAccountsResponse): { readonly text: string; readonly tone: "fine" | "warn" } | undefined {
  if (answer.outcome === "listed") {
    if (answer.accounts.length === 0) return { text: "magpie keeps no account here yet. Add one with `magpie accounts add claude` on the computer.", tone: "warn" };
    if (answer.accounts.every((account) => account.active || account.lapsed === true)) {
      return { text: "There is no other account to switch to.", tone: "fine" };
    }
    return undefined;
  }
  const text = answer.message ?? (answer.outcome === "unknown" ? "It is not known whether the switch was made. Look at the accounts again." : "Nothing changed.");
  return { text, tone: answer.outcome === "switched" || answer.outcome === "same" ? "fine" : "warn" };
}
