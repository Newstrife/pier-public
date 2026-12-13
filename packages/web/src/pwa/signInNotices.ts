/**
 * When the page tells its person about their sign-in on this device: before it ends, so that signing in
 * again keeps notifications on, and after a sign-in that could not keep them, to turn them back on.
 */

import type { PushResume } from "./pushSettings.ts";

/** The notice shows from this many days before the sign-in ends (it lasts 30). */
export const RENEW_NOTICE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1_000;

/** Whole days left, rounded up, while the sign-in ends within the notice window; undefined outside it or when unknown. */
export function renewalDaysLeft(expiresAt: string | undefined, now: number): number | undefined {
  if (expiresAt === undefined) return undefined;
  const left = Date.parse(expiresAt) - now;
  if (Number.isNaN(left) || left <= 0 || left > RENEW_NOTICE_DAYS * DAY_MS) return undefined;
  return Math.ceil(left / DAY_MS);
}

/** What the notice says; it names notifications only when they are on here, since only then do they stop. */
export function renewalNotice(daysLeft: number, notificationsOn: boolean): string {
  const when = daysLeft <= 1 ? "within a day" : `in ${daysLeft} days`;
  return `Your sign-in on this device ends ${when}.${notificationsOn ? " Notifications here stop then." : ""}`;
}

export interface ResumeContext {
  readonly actorId: string;
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly permission: NotificationPermission | undefined;
}

/**
 * Whether to offer turning notifications back on: they were on in this installation for this same person
 * before the sign-in ended, are off now, and the device has not blocked them. Turning them off, choosing
 * "Not now", or another person signing in drops the record, so none of those is asked again.
 */
export function offersPushResume(resume: PushResume | undefined, context: ResumeContext): boolean {
  return resume !== undefined && resume.actorId === context.actorId && context.supported && !context.enabled && context.permission !== "denied";
}
