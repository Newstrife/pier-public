import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import {
  HANDLE_PATTERN,
  type CachedRuntimeUsageDto,
  type CredentialLimitDto,
  type ManagedAgentDto,
  type QueuedWakeDto,
  type RunDto,
  type RunnerDto,
} from "@pier/shared/protocol";
import { limitNote } from "../agents/agentDetails.ts";
import { buildComputersSectionSummary, describeComputerStatus, normalizePairCode, suggestedName, summarizeComputerSlotGroups } from "../manage/manageView.ts";
import { describeComputerMachine } from "../manage/computerMachine.ts";
import { activeAgents, comparisonRows } from "../manage/computerSummary.ts";
import {
  cliFileName,
  cliInstallCommand,
  DOWNLOADS_FOLDER,
  installScriptCommand,
} from "../manage/cliInstall.ts";
import { MANAGE_HASH } from "../routes.ts";
import { managePaneHash } from "../paneRoute.ts";
import { buildComputerRuntimeSlots } from "../runs/slots.ts";
import { ALERT, Avatar, CHIP, FIELD, formatTime, Icon, LINK, OUTLINE_BUTTON, PRESSED_BUTTON, PRIMARY_BUTTON, QUIET_BUTTON, RuntimeIcon, TONE } from "./bits.tsx";
import { saveBlobAs } from "./ImagePreview.tsx";
import { reportFailure } from "./kit.tsx";
import { messageOf, useActors, useRunners, useSession } from "./session.ts";
import { FORM_CARD, LABEL, NAME_RULE, NOTE, SectionHead, useRefresh } from "./ManageShared.tsx";
import { usePane } from "./PaneContext.ts";
import { useAgentChanges } from "./ComputerPane.tsx";
import "./computerComparison.css";

export function Computers({
  sectionRef,
  pairCode,
  runnersQuery,
  managedAgents,
  runs,
  queued,
  limits,
  nowMs,
  onFilterAgentsByComputer,
}: {
  readonly sectionRef: React.RefObject<HTMLElement | null>;
  readonly pairCode: string | undefined;
  readonly runnersQuery: ReturnType<typeof useRunners>;
  readonly managedAgents: readonly ManagedAgentDto[];
  readonly runs: readonly RunDto[] | undefined;
  readonly queued: readonly QueuedWakeDto[];
  readonly limits: readonly CredentialLimitDto[];
  readonly nowMs: number;
  onFilterAgentsByComputer(runnerId: string): void;
}) {
  const [adding, setAdding] = useState(pairCode !== undefined);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const runnersList = runnersQuery.data?.runners;

  const sectionSummary = useMemo(
    () => buildComputersSectionSummary({ runners: runnersList, runs, queued }),
    [runnersList, runs, queued],
  );

  const closeAdd = useCallback(() => {
    setAdding(false);
    queueMicrotask(() => addButtonRef.current?.focus({ preventScroll: true }));
  }, []);

  return (
    <section
      ref={sectionRef}
      className="computers"
      id="manage-computers"
      aria-labelledby="manage-computers-heading"
    >
      <SectionHead
        id="manage-computers-heading"
        title="Computers"
        count={runnersList?.length}
        summary={
          (sectionSummary.alertNotes.length > 0 || sectionSummary.activityNotes.length > 0) && (
            <span
              className="computer-summary flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs tabular-nums"
              data-wrap={sectionSummary.alertNotes.length > 0 || sectionSummary.activityNotes.length > 1}
            >
              {sectionSummary.alertNotes.map((note) => (
                <span key={note} className={`${CHIP} ${TONE.amber}`}>
                  {note}
                </span>
              ))}
              {sectionSummary.activityNotes.length > 0 && (
                <span className="text-ink-500 dark:text-ink-400">{sectionSummary.activityNotes.join(" · ")}</span>
              )}
            </span>
          )
        }
        action={
          <button
            ref={addButtonRef}
            type="button"
            aria-expanded={adding}
            className={adding ? PRESSED_BUTTON : OUTLINE_BUTTON}
            onClick={() => setAdding((open) => !open)}
          >
            Add a computer
          </button>
        }
      />

      {adding && <AddComputer initialCode={pairCode ?? ""} onDone={closeAdd} />}

      {runnersList === undefined ? (
        <p className="mt-2.5 text-sm text-ink-500">
          {runnersQuery.error === null ? "Loading…" : messageOf(runnersQuery.error)}
        </p>
      ) : runnersList.length === 0 ? (
        <div className="mt-2.5 rounded-lg border border-dashed border-ink-200 px-4 py-6 text-center dark:border-ink-800">
          <p className="text-sm text-ink-500 dark:text-ink-400">
            No computers are paired yet. Each runs the Pier daemon as you, with your logins. Add a computer shows how
            to install it on one and pair it.
          </p>
        </div>
      ) : (
        <div className="comparison">
          <div className="computer-heading" aria-hidden="true">
            <span>Computer</span>
            <span>Memory &amp; disk</span>
            <RuntimeHeadings />
          </div>
          <ul>
            {runnersList.map((runner) => (
              <ComputerRow
                key={runner.id}
                runner={runner}
                usage={runnersQuery.data?.usage ?? []}
                totalComputers={runnersList.length}
                agents={managedAgents}
                runs={runs}
                queued={queued}
                limits={limits}
                nowMs={nowMs}
                onFilterAgents={() => onFilterAgentsByComputer(runner.id)}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RuntimeHeadings() {
  return (
    <div className="runtime-line runtime-headings" aria-hidden="true">
      <span>Runtime</span><span>Task slots</span><span>Weekly quota</span><span>Resets in</span>
    </div>
  );
}

function Warning() {
  return (
    <svg aria-hidden="true" className="size-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
      <path d="M1.7 12.3 7 2.5a1.1 1.1 0 0 1 2 0l5.3 9.8a1 1 0 0 1-.9 1.6H2.6a1 1 0 0 1-.9-1.6ZM8 6v3m0 2.3v.1" />
    </svg>
  );
}

function Meter({ ratio, low }: { readonly ratio: number; readonly low: boolean }) {
  return (
    <span aria-hidden="true" className="computer-meter">
      <span className={low ? "low" : ""} style={{ width: `${ratio * 100}%` }} />
    </span>
  );
}

function ComputerRow({
  runner,
  usage,
  totalComputers,
  agents,
  runs,
  queued,
  limits,
  nowMs,
  onFilterAgents,
}: {
  readonly runner: RunnerDto;
  readonly usage: readonly CachedRuntimeUsageDto[];
  readonly totalComputers: number;
  readonly agents: readonly ManagedAgentDto[];
  readonly runs: readonly RunDto[] | undefined;
  readonly queued: readonly QueuedWakeDto[];
  readonly limits: readonly CredentialLimitDto[];
  readonly nowMs: number;
  onFilterAgents(): void;
}) {
  const { api } = useSession();
  const refresh = useRefresh();
  const [resuming, setResuming] = useState(false);
  const slotGroups =
    runs === undefined ? undefined : buildComputerRuntimeSlots({ runner, agents, runs, queued, limits, nowMs });
  const slotSummary = summarizeComputerSlotGroups(slotGroups);

  const status = describeComputerStatus(runner, (iso) => formatTime(iso));
  const { pause } = runner;
  const resume = (): void => {
    setResuming(true);
    api.resumeRunner(runner.id).then(
      () => {
        setResuming(false);
        refresh();
      },
      (error: unknown) => {
        setResuming(false);
        reportFailure(`${runner.name} is still paused`, messageOf(error));
      },
    );
  };

  const agentCountText =
    runner.agents.length === 0
      ? "No agents"
      : `${runner.agents.length} ${runner.agents.length === 1 ? "agent" : "agents"}`;

  const pane = usePane();
  const { data: actors } = useActors();
  const { changes } = useAgentChanges(runner);
  const people = activeAgents(slotGroups ?? []);
  const metrics = describeComputerMachine(runner, new Date(nowMs), (iso) => formatTime(iso));
  const rows = comparisonRows(runner, slotGroups, usage, nowMs);
  const limitsHref = managePaneHash(pane.base, "limits", runner.id);
  const detailHref = managePaneHash(pane.base, "computer", runner.id);
  const selected = pane.manage?.id === runner.id;
  const online = status.dotTone === "emerald";
  const working = slotSummary.atWorkCount > 0;
  const ages = new Set(rows.map((row) => row.age));
  const sharedAge = ages.size === 1 ? rows[0]?.age : undefined;

  return (
    <li className={selected ? "bg-ink-100/70 dark:bg-ink-800/60" : ""}>
      <div className={runner.online ? "computer-row" : "computer-row offline"}>
        <div className="computer-identity">
          <h3>
            <button
              type="button"
              aria-label={`Details of ${runner.name}`}
              aria-description={status.detail}
              aria-expanded={selected && pane.manage?.kind === "computer"}
              title={status.detail}
              onClick={(event) => pane.show(detailHref, event.currentTarget)}
            >
              {online && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-emerald-500" />}
              {runner.name}
              <Icon name="next" className="computer-arrow size-4 text-ink-400" />
            </button>
          </h3>
          <div className="computer-activity">
            {!online && <strong className="warning"><Warning />{status.label}</strong>}
            {(online || working) && (
              <strong className={working ? "at-work" : ""}>
                {working ? `${slotSummary.atWorkCount} at work` : runs === undefined ? "—" : "Idle"}
              </strong>
            )}
            {slotSummary.queuedCount > 0 && <span className={`${CHIP} ${TONE.amber}`}>{slotSummary.queuedCount} waiting</span>}
          </div>
          <div className="computer-assigned">
            {totalComputers > 1 && runner.agents.length > 0 ? (
              <button type="button" onClick={onFilterAgents} aria-label={`Filter agents on ${runner.name} (${runner.agents.length})`} className={LINK}>
                {agentCountText}
              </button>
            ) : agentCountText}
          </div>
          {people.length > 0 && (
            <div className="computer-active">
              {people.slice(0, 3).map(([handle, count]) => (
                <button
                  type="button" key={handle} aria-label={`Details of @${handle}, ${count} at work`}
                  onClick={(event) => pane.show(managePaneHash(pane.base, "agent", handle), event.currentTarget)}
                >
                  <Avatar agent handle={handle} size="tiny" seed={actors?.actors.find((actor) => actor.handle === handle)?.avatar_seed} />
                  <span className="truncate">{handle}</span>
                  {count > 1 && <span className={NOTE}>×{count}</span>}
                </button>
              ))}
              {people.length > 3 && (
                <button type="button" className={LINK} onClick={(event) => pane.show(detailHref, event.currentTarget)}>
                  +{people.length - 3} more
                </button>
              )}
            </div>
          )}
        </div>
        <div className="computer-resources">
          {metrics === null ? <span className={NOTE}>No readings</span> : metrics.items.map((item) => (
            <div key={item.kind} title={item.title}>
              <div className={`resource-line ${item.low ? "warning" : ""}`}>
                <span>{item.low && <Warning />}{item.label}</span><strong>{item.value}</strong>
              </div>
              <Meter ratio={item.usedRatio} low={item.low} />
              {!item.current && <div className={NOTE}>{item.updated}</div>}
            </div>
          ))}
        </div>
        <div className="computer-runtimes">
          <div className="runtime-data">
            {rows.length > 0 && <RuntimeHeadings />}
            {rows.map(({ runtime, label, slots, quota, failed, age }) => (
              <div key={runtime}>
                <div className="runtime-line">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium wrap-anywhere">
                    <RuntimeIcon runtime={runtime} className="size-4" />{label}
                  </span>
                  {slots ? (
                    <span className={`slot-count ${slots.full ? "warning" : slots.used ? "at-work" : ""}`}>
                      <Meter ratio={slots.ratio} low={slots.full} />
                      <span><span className="sr-only">Task slots </span><b>{slots.used}</b> / {slots.cap}</span>
                    </span>
                  ) : <span>—</span>}
                  <span className={`quota-left ${quota && quota.level !== "normal" && runner.online ? `warning ${quota.level}` : ""}`}>
                    {quota && quota.level !== "normal" && runner.online && <Warning />}
                    <span className="sr-only">Weekly quota </span>{quota ? `${quota.remaining} left` : "—"}
                  </span>
                  <span title={quota?.resetAt && formatTime(quota.resetAt)}><span className="sr-only">Resets in </span>{quota?.reset ?? "—"}</span>
                </div>
                {(failed || (!sharedAge && age)) && (
                  <p className={`text-right ${NOTE}`}>{failed && "Refresh failed. "}{!sharedAge && age && `Limits read ${age}`}</p>
                )}
              </div>
            ))}
          </div>
          {runner.runtimes !== null && (
            <button
              type="button"
              className="open-limits"
              aria-label={`Account limits on ${runner.name}`}
              aria-expanded={selected && pane.manage?.kind === "limits"}
              title={`Account limits on ${runner.name}`}
              onClick={(event) => pane.show(limitsHref, event.currentTarget)}
            >
              {sharedAge ? `Limits read ${sharedAge}` : "Account limits"}
            </button>
          )}
        </div>
        <div className={`computer-version ${NOTE}`}>
          {!runner.online ? status.detail : runner.speaks === false ? "Cannot take work" : changes.length > 0 ? (
            <span title={changes[0]?.text}>↑ Older daemon <code>{status.shortSha}</code></span>
          ) : null}
        </div>
      </div>
      {(slotSummary.overCap || slotSummary.limits.length > 0) && (
        <div className="flex flex-wrap gap-1.5 px-3.5 pb-2">
          {slotSummary.overCap && <span className={`${CHIP} ${TONE.amber}`}>Over lowered cap</span>}
          {slotSummary.limits.map(({ runtime, runtimeLabel, limit }) => (
            <span
              key={runtime ?? "__none__"}
              className={`${CHIP} gap-1 ${TONE.amber}`}
              title={limitNote(limit, (iso) => formatTime(iso))}
            >
              <RuntimeIcon runtime={limit.runtime} className="size-3.5" />
              <span>
                {runtimeLabel} {limit.failure === "rate_limited" ? "rate limited" : "usage limit"} until{" "}
                {formatTime(limit.until)}
              </span>
            </span>
          ))}
        </div>
      )}
      {pause !== null && (
        <div
          className={`mx-3.5 mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3 py-2 text-xs ring-1 ring-inset ${TONE.amber}`}
        >
          <p className="min-w-0 flex-1">
            Paused {pause.by === "upgrade" ? "by its upgrade" : "by an owner"} since {formatTime(pause.since)}
            {pause.reason === "" ? "" : `: ${pause.reason}`}. It is given no new work until the pause is lifted.
          </p>
          <button
            type="button"
            className={`${OUTLINE_BUTTON} px-2.5 py-1 text-xs`}
            disabled={resuming}
            onClick={resume}
          >
            {resuming ? "Resuming…" : "Resume"}
          </button>
        </div>
      )}
    </li>
  );
}

function AddComputer({ initialCode, onDone }: { readonly initialCode: string; onDone(): void }) {
  const { api } = useSession();
  const refresh = useRefresh();
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const normalized = normalizePairCode(code);
  const complete = normalized.length === 8;
  const waiting = useQuery({
    queryKey: ["manage", "pairing", normalized],
    queryFn: () => api.pairing(code),
    enabled: complete,
    retry: false,
  });
  const machine = complete ? waiting.data?.machine : undefined;
  const chosenName = name ?? (machine === undefined ? "" : suggestedName(machine));

  const approve = (event: FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    api.approvePairing(code, chosenName).then(
      () => {
        refresh();
        if (location.hash !== MANAGE_HASH) history.replaceState(null, "", MANAGE_HASH);
        onDone();
      },
      (error: unknown) => {
        setBusy(false);
        setProblem(messageOf(error));
      },
    );
  };

  return (
    <form
      className={FORM_CARD}
      onSubmit={approve}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.preventDefault();
          onDone();
        }
      }}
      aria-label="Add a computer"
    >
      {initialCode === "" ? (
        <InstallCli />
      ) : (
        <p className={NOTE}>Approve it only if your own computer shows this code.</p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex max-w-full flex-col gap-1">
          <span className={LABEL}>{initialCode === "" ? "2. Pairing code" : "Pairing code"}</span>
          <input
            className={`${FIELD} w-36 max-w-full font-mono tracking-wider uppercase`}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setName(undefined);
            }}
            placeholder="ABCD-EFGH"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            required
          />
        </label>
        <label className="flex max-w-full flex-col gap-1">
          <span className={LABEL}>Name</span>
          <input
            className={`${FIELD} w-48 max-w-full`}
            value={chosenName}
            onChange={(event) => setName(event.target.value)}
            placeholder="mac-mini"
            pattern={HANDLE_PATTERN.source}
            title={NAME_RULE}
            required
          />
        </label>
        <button type="submit" className={PRIMARY_BUTTON} disabled={busy || machine === undefined}>
          {busy ? "Approving…" : "Approve"}
        </button>
        <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>

      <p role="status" className="border-t border-ink-200 pt-3 text-sm leading-relaxed break-words dark:border-ink-800">
        {!complete ? (
          <span className="text-ink-500">Enter the 8-letter code it shows.</span>
        ) : waiting.isPending ? (
          <span className="text-ink-500">Looking for it…</span>
        ) : machine !== undefined ? (
          <span className="text-emerald-700 dark:text-emerald-400">
            <span className="font-mono">{machine}</span> is waiting to be added.
          </span>
        ) : (
          <span className="text-red-700 dark:text-red-400">{messageOf(waiting.error)}</span>
        )}
      </p>

      {problem !== undefined && (
        <p role="alert" className={ALERT}>
          {problem}
        </p>
      )}
    </form>
  );
}

/**
 * Step 1 of Add a computer: the one command that installs the package this server offers, pairs the computer and runs
 * its daemon as a service. A package from before the install script is installed by hand instead: saved here, its
 * SHA-256 checked first, then one command for the file. Nothing here holds up the approval below.
 */
function InstallCli() {
  const { api } = useSession();
  const offered = useQuery({ queryKey: ["runner-package"], queryFn: () => api.runnerPackage(), retry: false });
  const [downloading, setDownloading] = useState(false);
  const [downloadProblem, setDownloadProblem] = useState<string>();
  const [copied, setCopied] = useState(false);
  const target = offered.data ?? undefined;
  const oneLine = target?.installScript === true;
  const command = target === undefined ? undefined : oneLine ? installScriptCommand(location.origin) : cliInstallCommand(target, location.origin);

  const download = (): void => {
    if (target === undefined) return;
    setDownloading(true);
    setDownloadProblem(undefined);
    api
      .downloadRunnerPackage(target)
      .then(
        (blob) => saveBlobAs(blob, cliFileName(target)),
        (error: unknown) => setDownloadProblem(messageOf(error)),
      )
      .finally(() => setDownloading(false));
  };

  const copyCommand = (): void => {
    if (command === undefined) return;
    if (navigator.clipboard === undefined) {
      reportFailure("Clipboard is unavailable", "Select and copy the command manually.");
      return;
    }
    navigator.clipboard.writeText(command).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2_000);
      },
      () => reportFailure("Could not copy command", "Select and copy the command manually."),
    );
  };

  const checkoutSteps = "“Running a computer from a checkout” in the repository’s docs/computers.md";

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">1. Install Pier on the computer</p>
      {offered.isPending ? (
        <p className={NOTE}>Looking for the CLI package…</p>
      ) : offered.isError ? (
        <p role="alert" className={`${ALERT} flex flex-wrap items-center gap-2`}>
          <span>Could not look for the CLI package: {messageOf(offered.error)}</span>
          <button type="button" className={`${QUIET_BUTTON} px-2 py-0.5 text-xs`} onClick={() => void offered.refetch()}>
            Try again
          </button>
        </p>
      ) : target === undefined || command === undefined ? (
        <p className={NOTE}>
          This server has not released a CLI package yet. Until it does, a computer runs the daemon from a copy of the
          Pier repository: see {checkoutSteps}.
        </p>
      ) : oneLine ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">In a terminal on that computer, macOS or Linux, run</p>
            <button
              type="button"
              onClick={copyCommand}
              aria-label="Copy install command"
              className={`${QUIET_BUTTON} px-2 py-0.5 text-xs`}
            >
              {copied ? "Copied" : "Copy command"}
            </button>
          </div>
          <pre className="rounded-md bg-white px-2.5 py-1.5 font-mono text-xs break-all whitespace-pre-wrap ring-1 ring-ink-200 ring-inset dark:bg-ink-950 dark:ring-ink-800">
            {command}
          </pre>
          <p className={NOTE}>
            It prints an 8-letter code: enter it below, and approve only a code shown on your own computer. Then it
            installs Pier {target.version}, its SHA-256 checked, and runs the daemon as a service (launchd on macOS,
            systemd on Linux): it starts when you log in and is restarted when it exits, so the terminal can be closed.
            It uses Node.js 24 or later when the computer has it, and otherwise fetches Node.js for Pier alone. The
            computer also needs a signed-in agent runtime: Claude Code, Codex, Antigravity, Kimi Code, DeepSeek
            Harness or MiniMax Code. Run the same command again to upgrade: it waits for the agents’ turns to end.
          </p>
          <p className={NOTE}>Running it from a copy of the Pier repository instead? See {checkoutSteps}.</p>
        </>
      ) : (
        <>
          <p className={NOTE}>
            It needs Node.js 24 or later, with a global npm folder you can write to (Homebrew’s{" "}
            <code className="font-mono">brew install node</code> gives one), and a signed-in agent runtime: Claude
            Code, Codex, Antigravity, Kimi Code, DeepSeek Harness or MiniMax Code.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={OUTLINE_BUTTON} disabled={downloading} onClick={download}>
              {downloading ? "Downloading…" : `Download ${cliFileName(target)}`}
            </button>
            <span className={NOTE}>Its SHA-256 is checked before it is saved.</span>
          </div>
          {downloadProblem !== undefined && (
            <p role="alert" className={ALERT}>
              Could not download it: {downloadProblem}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-sm">Then, in a terminal on that computer, run</p>
            <button
              type="button"
              onClick={copyCommand}
              aria-label="Copy install command"
              className={`${QUIET_BUTTON} px-2 py-0.5 text-xs`}
            >
              {copied ? "Copied" : "Copy command"}
            </button>
          </div>
          <pre className="rounded-md bg-white px-2.5 py-1.5 font-mono text-xs break-all whitespace-pre-wrap ring-1 ring-ink-200 ring-inset dark:bg-ink-950 dark:ring-ink-800">
            {command}
          </pre>
          <p className={NOTE}>
            Saved it somewhere else? Change <code className="font-mono">{DOWNLOADS_FOLDER}</code> to that folder. The
            login prints a link to this page with an 8-letter code: approve only a code shown on your own computer.
            Then the daemon is installed as a launchd service on macOS: it starts when you log in and is restarted when
            it exits, so the terminal can be closed. On Linux, the last step says to use{" "}
            <code className="font-mono">pier daemon install --no-service</code>, which prints the command to hand to a
            supervisor of your own.
          </p>
          <p className={NOTE}>Running it from a copy of the Pier repository instead? See {checkoutSteps}.</p>
        </>
      )}
    </div>
  );
}
