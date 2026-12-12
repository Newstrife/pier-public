import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { readStates } from "../db/schema.ts";
import { createActor, createConversation, createRealPgDatabase, seedWorkspace, type RealPgDatabase, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";

let server: RealPgDatabase;
let database: Database;
let api: ApiClient;
let workspace: Workspace;

beforeAll(async () => {
  server = await createRealPgDatabase();
  database = server.connect();
  api = apiClient(createApp({ db: database.db, isDraining: () => false }));
  workspace = await database.db.transaction(seedWorkspace);
});
afterAll(async () => {
  await server.drop();
});

const positions = async (actorId: string, ids: readonly string[]) => {
  const rows = await database.db
    .select({ id: readStates.targetId, position: readStates.sidebarPosition, pinnedAt: readStates.pinnedAt })
    .from(readStates)
    .where(and(eq(readStates.actorId, actorId), eq(readStates.targetKind, "conv"), inArray(readStates.targetId, ids)));
  return new Map(rows.map((row) => [row.id, row]));
};

describe("ordering a sidebar section at the same time as something else", () => {
  it("applies two first orders of a section with no read-state rows one after the other, whichever comes last winning whole", async () => {
    for (let round = 0; round < 5; round += 1) {
      const person = await database.db.transaction((tx) => createActor(tx, "human"));
      const ids: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        ids.push((await database.db.transaction((tx) => createConversation(tx, { kind: "channel" }, [person.id]))).id);
      }
      const forward = ids;
      const backward = ids.toReversed();
      const results = await Promise.all([
        api.sidebarOrder(person, { section: "channels", targets: forward }),
        api.sidebarOrder(person, { section: "channels", targets: backward }),
      ]);
      expect(results.map((r) => r.status), JSON.stringify(results.map((r) => r.body))).toEqual([200, 200]);
      const placed = await positions(person.id, ids);
      const order = ids.toSorted((a, b) => (placed.get(a)?.position ?? 0) - (placed.get(b)?.position ?? 0));
      expect([forward, backward]).toContainEqual(order);
    }
  });

  it("lets three people order Direct messages with each other at once, making the missing ones without waiting in a circle", async () => {
    for (let round = 0; round < 5; round += 1) {
      const [a, b, c] = await Promise.all([0, 1, 2].map(() => database.db.transaction((tx) => createActor(tx, "human"))));
      if (a === undefined || b === undefined || c === undefined) throw new Error("three people were not made");
      const results = await Promise.all([
        api.sidebarOrder(a, { section: "dms", targets: [`@${b.handle}`, `@${c.handle}`] }),
        api.sidebarOrder(b, { section: "dms", targets: [`@${c.handle}`, `@${a.handle}`] }),
        api.sidebarOrder(c, { section: "dms", targets: [`@${a.handle}`, `@${b.handle}`] }),
      ]);
      expect(results.map((r) => r.status), JSON.stringify(results.map((r) => r.body))).toEqual([200, 200, 200]);
      expect(results.map((r) => r.body.placed.length)).toEqual([2, 2, 2]);
    }
  });

  it("never leaves a pinned row with a place from Channels, nor an unpinned one with a place from Pinned, when pins and orders cross", async () => {
    for (let round = 0; round < 5; round += 1) {
      const a = await database.db.transaction((tx) => createConversation(tx, { kind: "channel" }, [workspace.ownerId]));
      const b = await database.db.transaction((tx) => createConversation(tx, { kind: "channel" }, [workspace.ownerId]));
      const c = await database.db.transaction((tx) => createConversation(tx, { kind: "channel" }, [workspace.ownerId]));
      expect((await api.pin(workspace.owner, c.id, true)).status).toBe(200);

      const results = await Promise.all([
        api.sidebarOrder(workspace.owner, { section: "channels", targets: [b.id, a.id] }),
        api.pin(workspace.owner, b.id, true),
        api.sidebarOrder(workspace.owner, { section: "pinned", targets: [c.id] }),
        api.pin(workspace.owner, c.id, false),
      ]);
      expect(results.map((r) => r.status), JSON.stringify(results.map((r) => r.body))).toEqual([200, 200, 200, 200]);

      const placed = await positions(workspace.ownerId, [a.id, b.id, c.id]);
      // b ends pinned; whether the order came before or after, it holds no Channels place.
      expect(placed.get(b.id)?.pinnedAt).not.toBeNull();
      expect(placed.get(b.id)?.position).toBeNull();
      // c ends unpinned; whether the Pinned order came before or after, it holds no Pinned place.
      expect(placed.get(c.id)?.pinnedAt).toBeNull();
      expect(placed.get(c.id)?.position).toBeNull();
      expect(placed.get(a.id)?.position).toBe(1);
    }
  });
});
