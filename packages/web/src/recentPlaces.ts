/**
 * The places a person opened last on this device, for the top of the ⌘K palette (T-425). Only references are kept,
 * under the actor's id: a channel or a person by id (their names can change), a Task or Doc by ref. Titles and names
 * come from what the page can see when the palette opens.
 */

import { DOC_REF_PATTERN, TASK_REF_PATTERN, UUID_PATTERN } from "@pier/shared/protocol";

import { threadOf, type Place } from "./routes.ts";

export const RECENT_PLACES_LIMIT = 20;

/** The key a channel, direct conversation, Task or Doc is kept under, which is also its id in the palette. */
export const channelKey = (id: string): string => `channel:${id}`;
export const dmKey = (actorId: string): string => `dm:${actorId}`;
export const taskKey = (ref: string): string => `task:${ref.toUpperCase()}`;
export const docKey = (ref: string): string => `doc:${ref.toUpperCase()}`;

export const recentPlacesStorageKey = (actorId: string): string => `pier.recent.${actorId}`;

type RecentStorage = Pick<Storage, "getItem" | "setItem">;

const KEY_PATTERN = /^(?:(?:channel|dm):[0-9a-f-]{36}|task:T-[1-9]\d{0,14}|doc:D-[1-9]\d{0,14})$/;

/** The kept keys, the newest first; anything unreadable counts as nothing kept. */
export function readRecentPlaces(storage: RecentStorage | undefined, actorId: string): readonly string[] {
  try {
    const raw = storage?.getItem(recentPlacesStorageKey(actorId));
    const parsed: unknown = raw === null || raw === undefined ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((key): key is string => typeof key === "string" && KEY_PATTERN.test(key)).slice(0, RECENT_PLACES_LIMIT);
  } catch {
    return [];
  }
}

/** Puts `key` first, once, and keeps the newest `RECENT_PLACES_LIMIT`. A full or blocked storage keeps what it had. */
export function rememberRecentPlace(storage: RecentStorage | undefined, actorId: string, key: string): void {
  if (storage === undefined || !KEY_PATTERN.test(key)) return;
  const kept = readRecentPlaces(storage, actorId);
  if (kept[0] === key) return;
  const next = [key, ...kept.filter((each) => each !== key)].slice(0, RECENT_PLACES_LIMIT);
  try {
    storage.setItem(recentPlacesStorageKey(actorId), JSON.stringify(next));
  } catch {
    // Private browsing or a full quota: the palette just shows fewer recent places.
  }
}

export interface RecentPlaceLookup {
  /** The id of the channel the page lists under `target` (`#dev`), if any. */
  channelId(target: string): string | undefined;
  /** The id of the person or agent with `handle`, if any. */
  actorId(handle: string): string | undefined;
}

/**
 * The key `place` is kept under: a Task opened beside a list or channel counts as the Task, a Doc's page or
 * discussion as the Doc, a channel or direct conversation as itself. Threads and every other page are not kept.
 */
export function recentKeyForPlace(place: Place | undefined, lookup: RecentPlaceLookup): string | undefined {
  if (place === undefined) return undefined;
  if (place.kind === "doc") return docKey(place.ref);
  if (place.kind === "board" || place.kind === "activity") return place.taskRef === undefined ? undefined : taskKey(place.taskRef);
  if (place.kind !== "conversation") return undefined;
  if (place.taskRef !== undefined) return taskKey(place.taskRef);
  const target = place.target;
  if (TASK_REF_PATTERN.test(target)) return taskKey(target);
  if (DOC_REF_PATTERN.test(target)) return docKey(target);
  if (threadOf(target) !== undefined || UUID_PATTERN.test(target)) return undefined;
  if (target.startsWith("#")) {
    const id = lookup.channelId(target);
    return id === undefined ? undefined : channelKey(id);
  }
  if (target.startsWith("@")) {
    const id = lookup.actorId(target.slice(1));
    return id === undefined ? undefined : dmKey(id);
  }
  return undefined;
}
