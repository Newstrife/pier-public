import { loadSessionActor, loadSessionKey } from "../session.ts";

const SIGN_IN_LOCK = "pier-sign-in";

/**
 * From sending a sign-in until its key is stored, the browser may already send the new cookie while the
 * page still sends the old key: a refusal in that window, in any tab, waits for this before it counts.
 * Waiting takes no other lock, and a sign-in holds the notification settings lock before this one, so a
 * notification settings request refused meanwhile cannot wait on a sign-in that waits on it.
 */
export function holdingSignIn<T>(work: () => Promise<T>): Promise<T> {
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(SIGN_IN_LOCK, work) : work();
}

/**
 * After the server refused what was sent with `sentKey`: once any sign-in under way here or in another tab is
 * done, whether the same person (`actorId`) signed in again since under a new key, so it may be sent again under
 * that one instead of signing the new sign-in out.
 */
export async function signedInAgainSince(sentKey: string | undefined, actorId: string | undefined): Promise<boolean> {
  if (actorId === undefined) return false;
  await holdingSignIn(async () => undefined);
  const current = loadSessionKey();
  return current !== undefined && current !== sentKey && loadSessionActor()?.id === actorId;
}
