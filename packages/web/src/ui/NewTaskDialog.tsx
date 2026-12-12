import type { Dialog } from "@base-ui/react/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { MAX_TASK_TITLE_LENGTH } from "@pier/shared/protocol";

import { isImeComposing } from "../keyboard.ts";
import {
  buildCreateTaskBody,
  newTaskAssigneeOptions,
  newTaskHomeOptions,
  resolveNewTaskChoice,
  resolveNewTaskHome,
} from "../tasks/board.ts";
import { ALERT, FIELD, PRIMARY_BUTTON } from "./bits.tsx";
import { ModalDialog, Select } from "./kit.tsx";
import { messageOf, useActors, useChannels, useSession } from "./session.ts";

/**
 * A Task is made with a title and, if wanted, someone to have it and a Home channel that scopes who sees it. Opened
 * from the Board's New Task button, or over any page with `c` or the command palette (T-425), where `initialHome` is
 * the channel on screen.
 */
export function NewTaskDialog({
  open,
  onClose,
  onCreated,
  finalFocus,
  initialHome = null,
}: {
  readonly open: boolean;
  onClose(): void;
  onCreated(ref: string, title: string): void;
  readonly finalFocus?: Dialog.Popup.Props["finalFocus"];
  readonly initialHome?: string | null | undefined;
}) {
  const { api } = useSession();
  const queries = useQueryClient();
  const actors = useActors().data?.actors;
  const channelsQuery = useChannels();
  const titleInputRef = useRef<HTMLInputElement>(null);
  const pendingRefocusTitleRef = useRef(false);
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [home, setHome] = useState<string | null>(initialHome);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string>();

  useLayoutEffect(() => {
    if (!adding && pendingRefocusTitleRef.current) {
      pendingRefocusTitleRef.current = false;
      titleInputRef.current?.focus({ preventScroll: true });
    }
  }, [adding]);

  const assigneeChoices = useMemo(() => newTaskAssigneeOptions(actors ?? []), [actors]);
  const channels = channelsQuery.data?.channels;
  const homeChoices = useMemo(() => newTaskHomeOptions(channels ?? []), [channels]);
  const effectiveAssignee = resolveNewTaskChoice(assignee, assigneeChoices);
  const effectiveHome = resolveNewTaskHome(home, homeChoices, channels !== undefined);
  const requestBody =
    effectiveHome.unavailable === undefined
      ? buildCreateTaskBody({ title, assignee: effectiveAssignee, home: effectiveHome.value })
      : undefined;

  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (requestBody === undefined || adding) return;
    setAdding(true);
    setProblem(undefined);
    try {
      const { task } = await api.createTask(requestBody);
      onCreated(task.ref, task.title);
      setTitle("");
      onClose();
      void queries.invalidateQueries({ queryKey: ["tasks"] });
    } catch (error) {
      pendingRefocusTitleRef.current = true;
      setProblem(`Not added: ${messageOf(error)}`);
    } finally {
      setAdding(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={() => {
        if (!adding) {
          setProblem(undefined);
          onClose();
        }
      }}
      initialFocus={titleInputRef}
      finalFocus={finalFocus}
      title="New Task"
    >
      <form onSubmit={(event) => void add(event)} className="space-y-3.5 px-4 py-4">
        <div className="space-y-1.5">
          <label htmlFor="new-task-title" className="block text-xs font-medium text-ink-600 dark:text-ink-400">
            Title
          </label>
          <input
            ref={titleInputRef}
            id="new-task-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && isImeComposing(event.nativeEvent)) {
                event.preventDefault();
              }
            }}
            maxLength={MAX_TASK_TITLE_LENGTH}
            placeholder="What is to be done"
            aria-label="Title of the new Task"
            readOnly={adding}
            className={`${FIELD} block w-full read-only:opacity-60`}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <span className="block text-xs font-medium text-ink-600 dark:text-ink-400">Assignee</span>
            <Select
              label="Who the new Task is for"
              value={effectiveAssignee}
              options={assigneeChoices}
              onChange={setAssignee}
              disabled={adding}
              className={`${FIELD} w-full`}
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <span className="block text-xs font-medium text-ink-600 dark:text-ink-400">Home channel</span>
            <Select
              label="Home channel of the new Task"
              value={effectiveHome.value}
              options={effectiveHome.options}
              onChange={setHome}
              disabled={adding}
              className={`${FIELD} w-full`}
            />
          </div>
        </div>
        {effectiveHome.unavailable === "missing" && (
          <p role="alert" className={ALERT}>
            {effectiveHome.value} cannot be the Home of a Task. Pick another Home channel, or For everyone.
          </p>
        )}
        {problem !== undefined && (
          <p role="alert" className={ALERT}>
            {problem}
          </p>
        )}
        <div className="flex justify-end pt-0.5">
          <button type="submit" className={PRIMARY_BUTTON} disabled={requestBody === undefined || adding}>
            {adding ? "Adding…" : effectiveHome.unavailable === "loading" ? "Loading channels…" : "Add Task"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
