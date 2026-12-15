/**
 * The one route GitHub calls (T-688): its webhook deliveries, before the `/api/*` sign-in, since GitHub has no
 * token of ours. The signature is checked on the raw bytes before anything is parsed; what follows is in
 * github/webhook.ts. Without a secret this route is not served, and the path answers as any other without a token.
 */

import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { ApiErrorCode, ApiErrorResponse } from "@pier/shared/protocol";

import { GITHUB_WEBHOOK_PATH, MAX_WEBHOOK_BODY_BYTES, RINGING_EVENTS, signatureMatches } from "../github/webhook.ts";
import { noteErrorCode } from "../slowOperations.ts";
import type { Env } from "./requestHelpers.ts";

const errorBody = (code: ApiErrorCode, message: string): ApiErrorResponse => {
  noteErrorCode(code);
  return { error: { code, message } };
};

export function serveGithubWebhook(app: Hono<Env>, { secret, ring }: { readonly secret: string; readonly ring: () => void }): void {
  app.post(
    GITHUB_WEBHOOK_PATH,
    bodyLimit({ maxSize: MAX_WEBHOOK_BODY_BYTES, onError: (c) => c.json(errorBody("INVALID_REQUEST", "The request body is too large."), 413) }),
    async (c) => {
      const body = new Uint8Array(await c.req.arrayBuffer());
      if (!signatureMatches(secret, body, c.req.header("x-hub-signature-256"))) {
        return c.json(errorBody("UNAUTHENTICATED", "The signature does not match."), 401);
      }
      // GitHub waits 10 seconds for an answer: the round itself comes later.
      if (RINGING_EVENTS.has(c.req.header("x-github-event") ?? "")) ring();
      return c.body(null, 202);
    },
  );
}
