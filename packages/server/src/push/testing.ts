import { createDecipheriv, createECDH, hkdfSync, randomBytes, randomUUID, type ECDH } from "node:crypto";
import { sql } from "drizzle-orm";

import type { PierPush } from "@pier/shared/protocol";
import type { DbPool } from "../db/client.ts";
import { pushSubscriptions, webSessions } from "../db/schema.ts";

export const endpointFor = (id: string) => `https://web.push.apple.com/${id}`;

/** A browser receives a single aes128gcm record (RFC 8291). Only its private key opens it. */
export function openRecord(body: Buffer, curve: ECDH, auth: Buffer): PierPush {
  const sender = body.subarray(21, 21 + body[20]!);
  const secret = curve.computeSecret(sender);
  const ikm = hkdfSync("sha256", secret, auth, Buffer.concat([Buffer.from("WebPush: info\0"), curve.getPublicKey(), sender]), 32);
  const salt = body.subarray(0, 16);
  const derive = (label: string, length: number) => Buffer.from(hkdfSync("sha256", Buffer.from(ikm), salt, Buffer.from(`Content-Encoding: ${label}\0`), length));
  const decipher = createDecipheriv("aes-128-gcm", derive("aes128gcm", 16), derive("nonce", 12));
  decipher.setAuthTag(body.subarray(-16));
  const plain = Buffer.concat([decipher.update(body.subarray(21 + sender.length, -16)), decipher.final()]);
  if (plain.at(-1) !== 2) throw new Error("A Web Push record must end with the last-record delimiter");
  return JSON.parse(plain.subarray(0, -1).toString("utf8")) as PierPush;
}

export interface TestDevice {
  readonly id: string;
  readonly installation: string;
  readonly endpoint: string;
  readonly curve: ECDH;
  readonly auth: Buffer;
}

/** Installations of one person, under one web sign-in, with real keys so what is sent to them can be opened. */
export async function signedInDevices(db: DbPool, actorId: string, count: number, preview = true): Promise<TestDevice[]> {
  const [session] = await db.insert(webSessions).values({
    tokenHash: randomUUID(), actorId, expiresAt: sql`now() + interval '1 day'`,
  }).returning();
  const devices: TestDevice[] = [];
  for (let i = 0; i < count; i++) {
    const installation = randomUUID();
    const curve = createECDH("prime256v1");
    const p256dh = curve.generateKeys().toString("base64url");
    const auth = randomBytes(16);
    const [row] = await db.insert(pushSubscriptions).values({
      sessionId: session!.id, installation, endpoint: endpointFor(installation), p256dh, auth: auth.toString("base64url"),
      subject: "mailto:test@example.org", preview,
    }).returning({ id: pushSubscriptions.id });
    devices.push({ id: row!.id, installation, endpoint: endpointFor(installation), curve, auth });
  }
  return devices;
}
