/**
 * `@all` (T-402): written by a person in a channel, or in a thread under one, it mentions everyone in that channel
 * at the time, the sender and archived agents left out (`MessageDto.mentions_all` says how many). Anyone else's, and
 * one anywhere else, is plain text. So no actor may have `all` as a handle.
 */
export const MENTION_ALL = "all";

/** Handles nobody may take, since a mention of them means something else. */
export const isReservedHandle = (handle: string): boolean => handle.toLowerCase() === MENTION_ALL;

/** Why a reserved handle cannot be taken. */
export const reservedHandleRefusal = (handle: string): string =>
  `"${handle}" cannot be a handle: @${MENTION_ALL} mentions everyone in a channel. Choose another.`;
