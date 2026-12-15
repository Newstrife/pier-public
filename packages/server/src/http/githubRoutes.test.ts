import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { DbPool } from "../db/client.ts";
import { githubWebhookSecretFromEnv, MAX_WEBHOOK_BODY_BYTES, signatureMatches } from "../github/webhook.ts";
import { createApp } from "./app.ts";

/** Readable and low in entropy, so that the public snapshot's gitleaks scan does not take it for a key. */
const SECRET = "webhook-test-secret-not-a-real-one";
const sign = (body: string | Uint8Array, secret = SECRET): string => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

/** A delivery reads no database, and neither does refusing a request without a token or a session. */
const db = new Proxy({}, { get: () => { throw new Error("The database was read."); } }) as unknown as DbPool;
let rings = 0;
const withSecret = createApp({ db, isDraining: () => false, githubWebhook: { secret: SECRET, ring: () => { rings += 1; } } });
const without = createApp({ db, isDraining: () => false });

const deliver = (app: ReturnType<typeof createApp>, body: string, headers: Record<string, string>) =>
  app.request("/api/github/webhook", { method: "POST", body, headers: { "content-type": "application/json", ...headers } });

describe("POST /api/github/webhook", () => {
  const payload = JSON.stringify({ action: "completed", check_suite: { head_sha: "abc" }, repository: { full_name: "acme/web" } });

  it("rings for a signed delivery about a pull request, before any sign-in, and answers at once", async () => {
    const before = rings;
    for (const event of ["pull_request", "pull_request_review", "issue_comment", "check_suite"]) {
      const answer = await deliver(withSecret, payload, { "x-github-event": event, "x-hub-signature-256": sign(payload), "x-github-delivery": "d-1" });
      expect(answer.status, event).toBe(202);
      expect(await answer.text()).toBe("");
    }
    expect(rings - before).toBe(4);
  });

  it("answers GitHub's ping and other events without ringing", async () => {
    const before = rings;
    for (const event of ["ping", "push", "installation", ""]) {
      const answer = await deliver(withSecret, payload, { "x-github-event": event, "x-hub-signature-256": sign(payload) });
      expect(answer.status, event).toBe(202);
    }
    expect(rings).toBe(before);
  });

  it("refuses a delivery whose signature is missing, malformed, made with another secret, or of other bytes", async () => {
    const before = rings;
    const wrong = [
      {},
      { "x-hub-signature-256": "" },
      { "x-hub-signature-256": "sha1=" + "0".repeat(40) },
      { "x-hub-signature-256": sign(payload).slice(0, -2) },
      { "x-hub-signature-256": sign(payload, "another secret that is long") },
      { "x-hub-signature-256": sign(payload + " ") },
    ];
    for (const headers of wrong) {
      const answer = await deliver(withSecret, payload, { "x-github-event": "pull_request", ...headers });
      expect(answer.status).toBe(401);
      expect(await answer.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "The signature does not match." } });
    }
    expect(rings).toBe(before);
  });

  it("refuses a body over the limit before checking it", async () => {
    const big = "x".repeat(MAX_WEBHOOK_BODY_BYTES + 1);
    const answer = await deliver(withSecret, big, { "x-github-event": "pull_request", "x-hub-signature-256": sign(big), "content-length": String(big.length) });
    expect(answer.status).toBe(413);
  });

  it("is not served without a secret: the path asks for a token as any other", async () => {
    const answer = await deliver(without, payload, { "x-github-event": "pull_request", "x-hub-signature-256": sign(payload) });
    expect(answer.status).toBe(401);
    expect(await answer.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });
});

describe("the webhook secret", () => {
  it("is read from PIER_GITHUB_WEBHOOK_SECRET, and a short one stops the server", () => {
    expect(githubWebhookSecretFromEnv({})).toBeUndefined();
    expect(githubWebhookSecretFromEnv({ PIER_GITHUB_WEBHOOK_SECRET: "  " })).toBeUndefined();
    expect(githubWebhookSecretFromEnv({ PIER_GITHUB_WEBHOOK_SECRET: ` ${SECRET}\n` })).toBe(SECRET);
    expect(() => githubWebhookSecretFromEnv({ PIER_GITHUB_WEBHOOK_SECRET: "short" })).toThrow(/at least 16/);
  });

  it("matches GitHub's documented example", () => {
    // docs.github.com, "Validating webhook deliveries": secret "It's a Secret to Everybody", payload "Hello, World!".
    const expected = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
    expect(signatureMatches("It's a Secret to Everybody", new TextEncoder().encode("Hello, World!"), expected)).toBe(true);
    expect(signatureMatches("It's a Secret to Everybody", new TextEncoder().encode("Hello, World?"), expected)).toBe(false);
    expect(signatureMatches("It's a Secret to Everybody", new TextEncoder().encode("Hello, World!"), undefined)).toBe(false);
  });
});
