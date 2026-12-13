import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PushOutcomes } from "@pier/shared/protocol";
import { createConversation, createRealPgDatabase, seedWorkspace, type RealPgDatabase } from "../db/testing.ts";
import { pushDeliveries, pushOutcomes, pushSubscriptions } from "../db/schema.ts";
import { createApp } from "../http/app.ts";
import { apiClient } from "../http/testing.ts";
import { deliverNextPush } from "./delivery.ts";
import { prunePushOutcomes } from "./outcomes.ts";
import { signedInDevices } from "./testing.ts";

const accepted = (): Response => new Response(null, { status: 201 });
const day = (ago: number) => sql`(now() AT TIME ZONE 'UTC')::date - ${ago}::int`;

let server: RealPgDatabase;
beforeAll(async () => { server = await createRealPgDatabase(); });
afterAll(async () => { await server?.drop(); });

it("counts one final outcome per push and device, only from the push service's answers, and events with no device", async () => {
  const { db } = server.connect();
  const ws = await db.transaction(seedWorkspace);
  const api = apiClient(createApp({ db, isDraining: () => false }));
  const room = await db.transaction(tx => createConversation(tx, { kind: "private" }, [ws.owner.id, ws.agent.id]));
  const task = (await api.createTask(ws.owner, { title: "Review", assignee: ws.agent.handle, home: `#${room.name}` })).body.task;
  const change = async (body: object) => expect((await api.updateTask(ws.agent, task.ref, body)).status).toBe(200);
  await change({ status: "in_progress" });
  let asked = 0;
  const ask = () => change({ status: "waiting", waiting_on: "answer", waiting_for: ws.owner.handle, waiting_note: `Question ${++asked}` });
  const counts = async () => (await api.call<PushOutcomes>(ws.owner.token, "GET", "/api/push/outcomes")).body;
  let answer: () => Response = accepted;
  const transport: typeof fetch = async () => answer();
  const drain = async () => { while (await deliverNextPush(db, transport)) { /* drain */ } };

  // No device yet: the question counts once, as an event.
  await ask();
  expect(await counts()).toEqual({ days: 7, counts: { accepted: 0, refused: 0, gone: 0, gave_up: 0, no_device: 1 } });

  // Two devices: two deliveries of one question.
  const devices = await signedInDevices(db, ws.owner.id, 2);
  await ask();
  await drain();
  expect((await counts()).counts).toMatchObject({ accepted: 2, no_device: 1 });

  // Failures that are retried count once, when the retries run out; a dropped connection is not an answer but still ends so.
  let calls = 0;
  answer = () => {
    calls += 1;
    if (calls % 2 === 0) throw new TypeError("network");
    return new Response(null, { status: 503 });
  };
  await ask();
  for (let round = 0; round < 8; round++) {
    await drain();
    await db.update(pushDeliveries).set({ dueAt: new Date(0) });
  }
  expect(await db.select().from(pushDeliveries)).toHaveLength(0);
  expect((await counts()).counts).toMatchObject({ accepted: 2, gave_up: 2 });

  // A refusal, then a retry that is accepted: one outcome each.
  answer = () => new Response(null, { status: 400 });
  await ask();
  await drain();
  calls = 0;
  answer = () => new Response(null, { status: ++calls === 1 ? 429 : 201 });
  await ask();
  await drain();
  await db.update(pushDeliveries).set({ dueAt: new Date(0) });
  await drain();
  expect((await counts()).counts).toMatchObject({ accepted: 4, refused: 2, gave_up: 2 });

  // What this server decides itself is no answer: an endpoint no longer supported.
  await db.update(pushSubscriptions).set({ endpoint: sql`'https://unsupported.example/' || ${pushSubscriptions.id}` })
    .where(eq(pushSubscriptions.id, devices[0]!.id));
  answer = () => new Response(null, { status: 410 });
  await ask();
  await drain();
  // The other device is gone: its subscription deleted, and counted once.
  expect(await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions)).toEqual([{ id: devices[0]!.id }]);
  expect(await counts()).toEqual({ days: 7, counts: { accepted: 4, refused: 2, gone: 1, gave_up: 2, no_device: 1 } });

  // Only the last 7 days show, and 30 are kept.
  await db.insert(pushOutcomes).values([
    { actorId: ws.owner.id, outcome: "refused", day: day(6) },
    { actorId: ws.owner.id, outcome: "refused", day: day(7) },
    { actorId: ws.owner.id, outcome: "refused", day: day(29) },
    { actorId: ws.owner.id, outcome: "refused", day: day(30) },
  ]);
  expect((await counts()).counts.refused).toBe(3);
  await prunePushOutcomes(db);
  expect(await db.select().from(pushOutcomes).where(eq(pushOutcomes.outcome, "refused"))).toHaveLength(5);

  // Only people receive notifications.
  expect((await api.call(ws.agent.token, "GET", "/api/push/outcomes")).status).toBe(403);
});
