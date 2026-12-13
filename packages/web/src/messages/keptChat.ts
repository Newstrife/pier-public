import { UUID_PATTERN, type ChannelsResponse, type ConversationDto, type InboxEntry } from "@pier/shared/protocol";

import { renamedTarget } from "../channels/renamed.ts";
import { paneRoute } from "../paneRoute.ts";
import { placeFromHash, streamOf, threadOf, threadTarget } from "../routes.ts";

/** A new DM may have no id yet. A standalone thread may know only its own id. */
export interface ChatAddress {
  readonly parent: string;
  readonly parentId?: string | undefined;
  readonly seq?: number | undefined;
  readonly threadId?: string | undefined;
  readonly between?: readonly [string, string] | undefined;
}

export interface KeptChat extends ChatAddress {
  readonly minimized: boolean;
}

/** A thread opened by UUID reports a display target such as #general:7, but no parent UUID. */
export function streamAddress(chat: ConversationDto): ChatAddress {
  const thread = chat.kind === "thread" ? threadOf(chat.target) : undefined;
  if (thread) return { parent: thread.channel, seq: thread.seq, threadId: chat.id, between: chat.between };
  const parent = chat.archived_at && chat.name && (chat.kind === "channel" || chat.kind === "private") ? "#" + chat.name : chat.target;
  return { parent, parentId: chat.id, between: chat.between };
}

export function chatKey(chat: ChatAddress): string {
  if (chat.seq === undefined) return chat.parentId ?? chat.parent;
  return chat.parentId ? threadTarget(chat.parentId, chat.seq) : chat.threadId ?? threadTarget(chat.parent, chat.seq);
}

export function sameChat(a: ChatAddress, b: ChatAddress): boolean {
  if (a.threadId && b.threadId) return a.threadId === b.threadId;
  if (a.seq !== b.seq) return false;
  if (a.parentId && b.parentId) return a.parentId === b.parentId;
  return a.parent === b.parent;
}

type Channels = ChannelsResponse["channels"];

/** An old name can belong to a new channel after archiving. Only the original id can identify the saved chat. */
export function chatView(chat: ChatAddress, channels: Channels | undefined) {
  const channel = chat.parent.startsWith("#");
  const current = channel ? channels?.find((entry) => entry.id === chat.parentId) : undefined;
  const unavailable = channel && chat.parentId !== undefined && !current;
  const parent = (chat.parentId ? current?.target : renamedTarget(chat.parent, channels)) ?? chat.parent;
  const label = chat.between ? chat.between.map((handle) => "@" + handle).join(" ↔ ") : parent;
  const address = unavailable || chat.between ? chat.parentId ?? parent : parent;
  return {
    parent,
    unavailable,
    label: chat.seq === undefined ? label : threadTarget(label, chat.seq),
    target: chat.seq === undefined ? address : threadTarget(address, chat.seq),
  };
}

/** A thread detail also observes its parent. Reuse the window's query when both name the same parent. */
export function detailParent(target: string, chat: KeptChat | undefined, channels: Channels | undefined): string {
  if (!chat || chat.seq !== undefined || !chat.parentId) return target;
  return chatView(chat, channels).target === target ? chat.parentId : target;
}

export function alreadyShown(chat: ChatAddress, hash: string, channels: Channels | undefined): boolean {
  const place = placeFromHash(hash);
  const { detail } = paneRoute(hash);
  const { target } = chatView(chat, channels);
  const matches = (raw: string): boolean => {
    const name = renamedTarget(raw, channels) ?? raw;
    return name === chatKey(chat) || name === chat.threadId || name === target ||
      (channels === undefined && name === (chat.seq === undefined ? chat.parent : threadTarget(chat.parent, chat.seq)));
  };
  // A native thread displays its parent too. A thread opened from a list has only a detail pane.
  return (place?.kind === "conversation" && (matches(place.target) || matches(streamOf(place.target)))) ||
    (detail?.kind === "conversation" && matches(detail.target));
}

export function chatUnread(chat: ChatAddress, target: string, entries: readonly InboxEntry[] | undefined) {
  const id = chat.seq === undefined ? chat.parentId : chat.threadId;
  return entries?.find(({ conversation }) => id ? conversation.id === id : conversation.target === target);
}

export const keptChatKey = (actorId: string): string => "pier.keptChat." + actorId;

export function restoreChat(raw: string | null): KeptChat | undefined {
  if (raw === null) return undefined;
  try {
    const chat: KeptChat = JSON.parse(raw);
    if (typeof chat.parent !== "string" || typeof chat.minimized !== "boolean") return undefined;
    if (!/^[#@][^\s:#@/]+$/.test(chat.parent) && !UUID_PATTERN.test(chat.parent)) return undefined;
    if (chat.parentId !== undefined && !UUID_PATTERN.test(chat.parentId)) return undefined;
    if (!chat.parentId && (chat.seq === undefined ? !chat.parent.startsWith("@") : !chat.threadId)) return undefined;
    if (chat.seq !== undefined && (!Number.isSafeInteger(chat.seq) || chat.seq < 1)) return undefined;
    if (chat.threadId !== undefined && !UUID_PATTERN.test(chat.threadId)) return undefined;
    if (chat.between !== undefined && (!Array.isArray(chat.between) || chat.between.length !== 2 ||
      chat.between.some((name) => typeof name !== "string"))) return undefined;
    return chat;
  } catch {
    return undefined;
  }
}

export function loadKeptChat(actorId: string): KeptChat | undefined {
  try {
    return restoreChat(sessionStorage.getItem(keptChatKey(actorId)));
  } catch {
    return undefined;
  }
}

export function saveKeptChat(actorId: string, chat?: KeptChat): void {
  try {
    if (chat) sessionStorage.setItem(keptChatKey(actorId), JSON.stringify(chat));
    else sessionStorage.removeItem(keptChatKey(actorId));
  } catch {
    // Browsers that disable storage still keep the chat while the page is open.
  }
}

/** Leave the panel's resize handle clear and keep the main composer's send button accessible. */
export function chatPlacement(width: number, height: number, left: number, edge: number, composerTop: number) {
  const right = width - edge + 16;
  const bottom = height - composerTop + 16;
  return { right, bottom, compact: width < 1024 || edge - left < 408 || composerTop < 352 };
}
