import { useRef, useState, type FormEvent } from "react";
import { AGENT_DESCRIPTION_MAX_LENGTH, AGENT_RUNTIMES, type AgentRole, type AgentRuntime, type RunnerDto } from "@pier/shared/protocol";
import { limitNote, runtimeCaveat, runtimeName } from "../agents/agentDetails.ts";
import { effortAfterModelChange, effortChoices, modelChoices, modelLabel } from "../agents/modelChoices.ts";
import { descriptionChange, descriptionLength, descriptionTooLong } from "../manage/agentDescription.ts";
import { groupQueuedWaits } from "../manage/agentRows.ts";
import { type ManagedAgentView } from "../manage/manageView.ts";
import { hashForAgentDetails, hashForConversation, hashForTarget } from "../routes.ts";
import {
  Avatar,
  CHIP,
  FIELD,
  formatTime,
  Icon,
  LINK,
  PRESSED_BUTTON,
  PRIMARY_BUTTON,
  QUIET_BUTTON,
  RuntimeIcon,
  TONE,
  Working,
} from "./bits.tsx";
import { reportFailure, Select } from "./kit.tsx";
import { AvatarPickerDialog } from "./AvatarPicker.tsx";
import { useCompositionTracker } from "./KeyboardShortcuts.tsx";
import { ArchiveAgent } from "./ManageAgentArchive.tsx";
import { LABEL, NOTE, useRefresh } from "./ManageShared.tsx";
import { messageOf, useSession } from "./session.ts";

export const RUNTIME_OPTIONS = AGENT_RUNTIMES.map((runtime) => ({
  value: runtime as string,
  label: runtimeName(runtime),
  icon: <RuntimeIcon runtime={runtime} className="size-4" />,
}));

/** The fields of an agent's form, in columns of one width (T-717). */
export const FORM_GRID = "grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3";
/** One labelled field in `FORM_GRID`. */
export const FORM_FIELD = "flex min-w-0 flex-col gap-1";
const GRID_SELECT = `${FIELD} w-full`;

const INITIAL_AGENT_CHANNELS_SHOWN = 8;
/** Conversations named beside one wait before the rest are counted. */
const WAIT_LINKS_SHOWN = 2;

/**
 * One agent in Manage → Agents: who it is and what it does, then where it runs and on what. Its Edit control opens
 * one panel under the row with the agent's channels, a link to its details and its settings, on the row's own surface.
 */
export function AgentRow({
  view,
  runners,
  open,
  onOpenChange,
}: {
  readonly view: ManagedAgentView;
  readonly runners: readonly RunnerDto[];
  readonly open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const { agent } = view;
  const { api } = useSession();
  const refresh = useRefresh();
  const [choosing, setChoosing] = useState(false);
  const avatarButton = useRef<HTMLButtonElement>(null);
  const [showAllChannels, setShowAllChannels] = useState(false);
  const currentRuntime = agent.runtime ?? "";
  const [runtime, setRuntime] = useState(currentRuntime);
  const [model, setModel] = useState(agent.model);
  const [effort, setEffort] = useState(agent.effort);
  // The computer chosen, by id: renamed while the form is open, it is still the one chosen, and another computer that
  // takes its old name is not (T-162). Its name now is what the move asks for.
  const currentRunnerId = agent.runner_id ?? "";
  const [runnerId, setRunnerId] = useState(currentRunnerId);
  const chosenRunner = runners.find((r) => r.id === runnerId);
  const agentRunner = runners.find((r) => r.id === agent.runner_id);
  const [role, setRole] = useState<AgentRole>(agent.role ?? "member");
  // What the form opened with, so a Save sends the description only when the owner changed it: one the agent set
  // meanwhile is not written back (T-746).
  const [descriptionAtOpen, setDescriptionAtOpen] = useState(view.description);
  const [description, setDescription] = useState(view.description ?? "");
  const [busy, setBusy] = useState(false);
  const composition = useCompositionTracker();

  const toggle = (): void => {
    if (open) {
      onOpenChange(false);
      return;
    }
    // From the agent as it is now: a change cancelled before is not carried into this one.
    setRuntime(currentRuntime);
    setModel(agent.model);
    setEffort(agent.effort);
    setRunnerId(currentRunnerId);
    setRole(agent.role ?? "member");
    setDescriptionAtOpen(view.description);
    setDescription(view.description ?? "");
    onOpenChange(true);
  };

  const tooLong = descriptionTooLong(description);
  const movingComputer = chosenRunner !== undefined && chosenRunner.id !== currentRunnerId;
  const switchingRuntime = runtime !== "" && runtime !== currentRuntime;

  const save = (event: FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    api
      .updateAgent(agent.handle, {
        // A new runtime takes the model and effort chosen with it, none meaning its defaults.
        ...(switchingRuntime ? { runtime: runtime as AgentRuntime, model, effort } : {}),
        ...(switchingRuntime || model === agent.model ? {} : { model }),
        ...(switchingRuntime || effort === agent.effort ? {} : { effort }),
        ...(movingComputer ? { runner: chosenRunner.name } : {}),
        ...(role === (agent.role ?? "member") ? {} : { role }),
        ...descriptionChange(descriptionAtOpen, description),
      })
      .then(
        () => {
          refresh();
          onOpenChange(false);
        },
        (error: unknown) => reportFailure(`@${agent.handle} was not changed`, messageOf(error)),
      )
      .finally(() => setBusy(false));
  };

  const shownChannels = showAllChannels ? agent.channels : agent.channels.slice(0, INITIAL_AGENT_CHANNELS_SHOWN);
  const hiddenChannelsCount = agent.channels.length - shownChannels.length;

  return (
    <li className={open ? "bg-ink-50 dark:bg-ink-900/60" : undefined}>
      <div className="flex items-start gap-2.5 px-3 py-2.5 sm:px-3.5">
        <button
          type="button"
          ref={avatarButton}
          className="relative shrink-0 rounded-lg hover:ring-2 hover:ring-signal-500 pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
          aria-label={`Change avatar for @${agent.handle}`}
          title="Change avatar"
          onClick={() => setChoosing(true)}
        >
          <Avatar handle={agent.handle} agent size="small" seed={view.avatarSeed} />
          <span className="absolute -right-1 -bottom-1 rounded-full bg-white p-0.5 text-ink-700 shadow-xs ring-1 ring-ink-200">
            <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" className="size-2.5">
              <path d="m2 11 8-8 3 3-8 8-4 1zm9-9 1-1q1-1 2 0l1 1q1 1 0 2l-1 1z" />
            </svg>
          </span>
        </button>
        {choosing && (
          <AvatarPickerDialog
            open
            onClose={() => setChoosing(false)}
            finalFocus={avatarButton}
            agent={{ handle: agent.handle, saved: view.avatarSeed }}
          />
        )}

        <div className="min-w-0 flex-1">
          {/* Who, and whether it is at work now. */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <a
              className="text-sm font-semibold text-ink-900 hover:underline dark:text-ink-100"
              href={hashForTarget(`@${agent.handle}`)}
            >
              @{agent.handle}
            </a>
            {view.hasDistinctDisplayName && (
              <span className="min-w-0 truncate text-sm text-ink-500 dark:text-ink-400">{view.displayName}</span>
            )}
            {view.role === "admin" && <span className={`${CHIP} ${TONE.neutral}`}>admin</span>}
            <AgentState view={view} />
          </div>

          {/* What it does. */}
          {view.description !== null && (
            <p
              className={`mt-0.5 text-[13px] leading-snug text-ink-600 dark:text-ink-300 ${open ? "break-words" : "truncate"}`}
              title={open ? undefined : view.description}
            >
              {view.description}
            </p>
          )}

          {/* Where it runs and on what, named as the form names them. */}
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs sm:gap-x-1.5 text-ink-500 dark:text-ink-400">
            {agent.runtime === null ? (
              <span className="font-medium text-amber-700 dark:text-amber-400">{view.runtimeLabel}</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-ink-700 dark:text-ink-300">
                <RuntimeIcon runtime={agent.runtime} className="size-3.5" />
                {view.runtimeLabel}
              </span>
            )}
            {agent.runtime !== null && (
              <>
                <Dot />
                <span className="break-all text-ink-700 dark:text-ink-300">{modelLabel(agentRunner, agent.runtime, agent.model)}</span>
              </>
            )}
            {agent.effort !== null && (
              <>
                <Dot />
                <span>{agent.effort} effort</span>
              </>
            )}
            <Dot />
            {agent.runner_name === null ? (
              <span className="font-medium text-amber-700 dark:text-amber-400">No computer</span>
            ) : (
              <span>
                on <span className="text-ink-700 dark:text-ink-300">{agent.runner_name}</span>
                {view.runnerStateNote !== null && (
                  <span className="text-amber-700 dark:text-amber-400"> ({view.runnerStateNote})</span>
                )}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          className={`${open ? PRESSED_BUTTON : QUIET_BUTTON} -my-0.5 shrink-0`}
          aria-expanded={open}
          onClick={toggle}
          aria-label={`Edit @${agent.handle}`}
        >
          Edit
          <Icon name="chevronDown" className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {open && (
        <form
          aria-label={`Settings of @${agent.handle}`}
          className="space-y-4 border-t border-ink-200/80 px-3 pt-3 pb-3.5 sm:px-3.5 sm:pl-[3.25rem] dark:border-ink-800"
          onSubmit={save}
          onKeyDown={(event) => {
            // Escape that confirms an IME candidate in the description is not a Cancel.
            if (event.key === "Escape" && !busy && !composition.isComposingKey(event.nativeEvent)) {
              event.preventDefault();
              onOpenChange(false);
            }
          }}
        >
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-500 dark:text-ink-400">
            {agent.channels.length === 0 ? (
              <span>Not in any channel</span>
            ) : (
              <>
                <span>In</span>
                {shownChannels.map((channelName, index) => (
                  <span key={channelName}>
                    <a
                      href={hashForTarget(`#${channelName}`)}
                      className="text-ink-700 hover:text-ink-950 hover:underline dark:text-ink-300 dark:hover:text-white"
                    >
                      #{channelName}
                    </a>
                    {index < shownChannels.length - 1 && ","}
                  </span>
                ))}
                {hiddenChannelsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAllChannels(true)}
                    className="rounded px-1 font-medium text-ink-500 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100"
                  >
                    +{hiddenChannelsCount} more
                  </button>
                )}
                {showAllChannels && agent.channels.length > INITIAL_AGENT_CHANNELS_SHOWN && (
                  <button
                    type="button"
                    onClick={() => setShowAllChannels(false)}
                    className="rounded px-1 font-medium text-ink-500 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100"
                  >
                    Show fewer
                  </button>
                )}
              </>
            )}
            {view.idleCount > 0 && (
              <>
                <Dot />
                <span className="tabular-nums">{view.idleCount} idle</span>
              </>
            )}
            <Dot />
            <a href={hashForAgentDetails(agent.handle)} className={LINK}>
              Open details
            </a>
          </div>

          <div className={FORM_FIELD}>
            <span className="flex items-baseline justify-between gap-2">
              <span className={LABEL}>Description</span>
              <span className={`${NOTE} tabular-nums ${tooLong ? "text-red-700 dark:text-red-400" : ""}`}>
                {descriptionLength(description)}/{AGENT_DESCRIPTION_MAX_LENGTH}
              </span>
            </span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              onCompositionStart={composition.onCompositionStart}
              onCompositionEnd={composition.onCompositionEnd}
              onKeyUp={composition.onKeyUp}
              onBlur={composition.onBlur}
              rows={3}
              placeholder="What it is for. Shown in pier actors, member lists and here."
              aria-invalid={tooLong}
              aria-label={`Description of @${agent.handle}`}
              className={`${FIELD} w-full resize-y py-1.5`}
            />
          </div>

          <div className={FORM_GRID}>
            <div className={FORM_FIELD}>
              <span className={LABEL}>Computer</span>
              <Select
                label={`Computer of @${agent.handle}`}
                value={runnerId}
                options={runners.map((r) => ({ value: r.id, label: r.name }))}
                onChange={setRunnerId}
                className={GRID_SELECT}
              />
            </div>
            <div className={FORM_FIELD}>
              <span className={LABEL}>Runtime</span>
              <Select
                label={`Runtime of @${agent.handle}`}
                value={runtime}
                options={RUNTIME_OPTIONS}
                onChange={(chosen) => {
                  // The old runtime's model and effort mean nothing to another: back to the agent's own when it returns.
                  setRuntime(chosen);
                  setModel(chosen === currentRuntime ? agent.model : null);
                  setEffort(chosen === currentRuntime ? agent.effort : null);
                }}
                className={GRID_SELECT}
              />
            </div>
            <ModelFields
              of={`@${agent.handle}`}
              runner={chosenRunner}
              runtime={runtime}
              model={model}
              effort={effort}
              onModel={setModel}
              onEffort={setEffort}
            />
            <div className={FORM_FIELD}>
              <span className={LABEL}>Role</span>
              <Select
                label={`Role of @${agent.handle}`}
                value={role}
                options={[
                  { value: "member", label: "Member" },
                  { value: "admin", label: "Admin" },
                ]}
                onChange={(value) => setRole(value === "admin" ? "admin" : "member")}
                className={GRID_SELECT}
              />
            </div>
          </div>

          {movingComputer && (
            <p className={NOTE}>
              Moving @{agent.handle} to <span className="font-medium">{chosenRunner.name}</span> starts its sessions anew there;
              refused while a Run is actively in a turn.
            </p>
          )}

          {switchingRuntime && (
            <p className={NOTE}>
              Switching @{agent.handle} to <span className="font-medium">{runtimeName(runtime)}</span> starts its sessions
              anew; its past Runs stay with {runtimeName(currentRuntime)}. Refused while a Run is actively in a turn.
            </p>
          )}

          {role === "admin" && (
            <p className={NOTE}>
              An admin agent creates and renames channels, adds and removes members (owners excepted), binds guides,
              and sets what other agents watch, in the channels it can see. Each change is recorded in the channel.
              This guards against mistakes; it is no security boundary between agents on one computer.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className={PRIMARY_BUTTON} disabled={busy || tooLong}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </button>
            <ArchiveAgent handle={agent.handle} disabled={busy} onArchived={() => onOpenChange(false)} />
          </div>
        </form>
      )}
    </li>
  );
}

function Dot() {
  return (
    // Between items on one line; on a phone the line wraps, so gaps alone part them there.
    <span aria-hidden="true" className="text-ink-300 max-sm:hidden dark:text-ink-600">
      ·
    </span>
  );
}

/** Whether the agent is at work, waits, or is held back, each said once. */
function AgentState({ view }: { readonly view: ManagedAgentView }) {
  const { agent } = view;
  return (
    <>
      {view.working !== null && (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
          <Working label={`@${agent.handle} is working`} />
          <span className={`${CHIP} ${TONE.sea}`}>
            {view.working.count > 1 ? `${view.working.count} working` : "Working"}
          </span>
          {view.working.conversation !== null && (
            <a className={LINK} href={hashForConversation(view.working.conversation)}>
              {view.working.conversation.target}
            </a>
          )}
        </span>
      )}

      {groupQueuedWaits(view.queued).map((group) => (
        <span key={group.label} className="inline-flex flex-wrap items-center gap-1 text-xs">
          <span className={`${CHIP} ${TONE.amber}`}>{group.label}</span>
          {group.conversations.slice(0, WAIT_LINKS_SHOWN).map((conversation, index, shown) => (
            <span key={conversation.id}>
              <a className={LINK} href={hashForConversation(conversation)}>
                {conversation.target}
              </a>
              {index < shown.length - 1 && ","}
            </span>
          ))}
          {group.conversations.length > WAIT_LINKS_SHOWN && (
            <span className="text-ink-500 tabular-nums dark:text-ink-400">+{group.conversations.length - WAIT_LINKS_SHOWN} more</span>
          )}
        </span>
      ))}

      {view.usageLimit !== null && (
        <span className={`${CHIP} ${TONE.amber}`} title={limitNote(view.usageLimit, (iso) => formatTime(iso))}>
          {view.usageLimit.failure === "rate_limited" ? "Rate limited" : "Usage limit"} until {formatTime(view.usageLimit.until)}
        </span>
      )}

      {view.backoffUntil !== null && <span className={`${CHIP} ${TONE.amber}`}>Paused until {formatTime(view.backoffUntil)}</span>}

      {(agent.runtime === null || agent.runner_name === null) && view.configIssue !== null && view.queued.length === 0 && (
        <span className={`${CHIP} ${TONE.amber}`}>{view.configIssue}</span>
      )}
    </>
  );
}

/**
 * An agent's model and effort, chosen from what its runtime on the chosen computer offers. Choosing another model
 * keeps the effort only when that model takes it too. Each is one cell of `FORM_GRID`.
 */
export function ModelFields({
  of,
  runner,
  runtime,
  model,
  effort,
  onModel,
  onEffort,
}: {
  /** Whose they are, for the dropdowns' labels. */
  readonly of: string;
  readonly runner: RunnerDto | undefined;
  readonly runtime: string;
  readonly model: string | null;
  readonly effort: string | null;
  onModel(model: string | null): void;
  onEffort(effort: string | null): void;
}) {
  const models = modelChoices(runner, runtime, model);
  const efforts = effortChoices(runner, runtime, model, effort);
  return (
    <>
      <div className={FORM_FIELD}>
        <span className={LABEL}>Model</span>
        <Select
          label={`Model of ${of}`}
          value={model}
          options={models.options}
          onChange={(chosen) => {
            onModel(chosen);
            onEffort(effortAfterModelChange(runner, runtime, chosen, effort));
          }}
          className={GRID_SELECT}
        />
      </div>
      <div className={FORM_FIELD}>
        <span className={LABEL}>Effort</span>
        <Select label={`Effort of ${of}`} value={effort} options={efforts.options} onChange={onEffort} className={GRID_SELECT} />
      </div>
      {[models.note ?? efforts.note, runtimeCaveat(runtime)].map(
        (note) =>
          note !== undefined && (
            <p key={note} className={`col-span-full ${NOTE}`}>
              {note}
            </p>
          ),
      )}
    </>
  );
}
