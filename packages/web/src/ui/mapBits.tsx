/**
 * The Map's visual language (T-679), shared with the usage timeline (T-676): blue while an agent has the work, amber
 * while it waits for a person, green once done, grey while nobody works on it.
 */

import type { TaskStatus } from "@pier/shared/protocol";

import type { HandsTone } from "../tasks/flowHands.ts";
import { Avatar, type AvatarSize } from "./bits.tsx";
import { useActors } from "./session.ts";

export type MapTone = HandsTone;

export const TONE_OF_STATUS: Record<TaskStatus, MapTone> = {
  in_progress: "agent",
  waiting: "person",
  done: "done",
  todo: "idle",
  backlog: "idle",
  canceled: "idle",
};

export const TONE_FILL: Record<MapTone, string> = {
  agent: "bg-sky-600 dark:bg-sky-400",
  person: "bg-amber-500 dark:bg-amber-400",
  done: "bg-emerald-600 dark:bg-emerald-400",
  idle: "bg-ink-300 dark:bg-ink-600",
};

/** The banner's surface: a faint wash of the tone with a hairline ring. */
export const TONE_SURFACE: Record<MapTone, string> = {
  agent: "bg-sky-50/70 ring-sky-700/15 dark:bg-sky-950/30 dark:ring-sky-400/20",
  person: "bg-amber-50/80 ring-amber-600/20 dark:bg-amber-950/30 dark:ring-amber-400/25",
  done: "bg-emerald-50/70 ring-emerald-600/15 dark:bg-emerald-950/30 dark:ring-emerald-400/20",
  idle: "bg-ink-50 ring-ink-300/60 dark:bg-ink-900/60 dark:ring-ink-700",
};

/** A Task card's surface by its status: the same wash, fainter. */
export const STATUS_SURFACE: Record<MapTone, string> = {
  agent: "bg-sky-50/50 ring-sky-700/20 dark:bg-sky-950/25 dark:ring-sky-400/25",
  person: "bg-amber-50/60 ring-amber-600/25 dark:bg-amber-950/25 dark:ring-amber-400/30",
  done: "bg-white ring-emerald-600/25 dark:bg-ink-900 dark:ring-emerald-400/25",
  idle: "bg-white ring-ink-200 dark:bg-ink-900 dark:ring-ink-700",
};

export function ToneDot({ tone, className = "" }: { readonly tone: MapTone; readonly className?: string }) {
  return <span aria-hidden="true" className={`inline-block size-2 shrink-0 rounded-full ${TONE_FILL[tone]} ${className}`} />;
}

/** Someone's avatar by handle, round for people and square for agents, as everywhere else. */
export function HandleAvatar({ handle, size = "icon" }: { readonly handle: string; readonly size?: AvatarSize }) {
  const actor = useActors().data?.actors.find((each) => each.handle === handle);
  return (
    <span title={`@${handle}`} className="inline-flex shrink-0">
      <Avatar handle={handle} agent={actor?.kind === "agent"} size={size} seed={actor?.avatar_seed} />
    </span>
  );
}

/** Whether a handle is an agent's, as far as the actors list says; anyone unknown counts as a person. */
export function useIsAgent(): (handle: string) => boolean {
  const actors = useActors().data?.actors;
  return (handle) => actors?.find((each) => each.handle === handle)?.kind === "agent";
}
