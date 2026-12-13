// How the web page signs in: `POST /auth/login` and the two halves of a sign-in.
import type { MeResponse } from "./index.ts";

/**
 * `POST /auth/login`: a person signs the page in with their handle and
 * password, or with their API token. Either way the answer sets the session
 * cookie and is `LoginResponse`.
 */
export type LoginBody = ({ readonly handle: string; readonly password: string } | { readonly token: string }) & {
  /** Keep this installation's notifications when the page's sign-in sent along (cookie and key) is the same person's and lasts. */
  readonly push_installation?: string | undefined;
};

/**
 * A page's sign-in is two random halves, both needed. The cookie holds one, HttpOnly. The page keeps the other
 * in its own storage and sends it in this header: a browser sends the cookie to every port of the host, so a
 * program on another port gets the cookie when the page there is opened, but never this half.
 */
export const SESSION_COOKIE = "pier_session";
export const SESSION_KEY_HEADER = "x-pier-session-key";

/** `POST /auth/login`: who signed in, and the half of the sign-in the page keeps. */
export interface LoginResponse extends MeResponse {
  readonly session_key: string;
  /** True when the `push_installation`'s notifications moved to this sign-in. */
  readonly push_kept?: boolean | undefined;
}
