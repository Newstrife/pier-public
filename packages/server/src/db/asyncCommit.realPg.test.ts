import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import { messageTransaction } from "./asyncCommit.ts";
import type { DbPool, DbTx } from "./client.ts";
import { createRealPgDatabase, type RealPgDatabase } from "./testing.ts";

let postgres: RealPgDatabase;
// One connection, so that a setting left behind by one transaction would show in the next.
let db: DbPool;

beforeAll(async () => {
  postgres = await createRealPgDatabase();
  db = postgres.connect({ maxConnections: 1 }).db;
  // A deferred trigger runs as the commit starts: it records the setting that commit is made under.
  await db.execute(sql`CREATE TABLE writes (label text PRIMARY KEY, committed_with text)`);
  await db.execute(sql`
    CREATE FUNCTION note_commit_setting() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE writes SET committed_with = current_setting('synchronous_commit') WHERE label = NEW.label;
      RETURN NULL;
    END $$
  `);
  await db.execute(sql`
    CREATE CONSTRAINT TRIGGER note_commit_setting AFTER INSERT ON writes
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION note_commit_setting()
  `);
});
beforeEach(async () => { await db.execute(sql`TRUNCATE writes`); });
afterAll(async () => { await postgres.drop(); });

const write = (label: string) => async (tx: DbTx): Promise<string> => {
  await tx.execute(sql`INSERT INTO writes (label) VALUES (${label})`);
  return label;
};
const setting = async (): Promise<string> => {
  const result = await db.execute(sql`SHOW synchronous_commit`) as unknown as { rows: { synchronous_commit: string }[] };
  return result.rows[0]!.synchronous_commit;
};
const committedWith = async (): Promise<Record<string, string>> => {
  const result = await db.execute(sql`SELECT label, committed_with FROM writes`) as unknown as { rows: { label: string; committed_with: string }[] };
  return Object.fromEntries(result.rows.map((row) => [row.label, row.committed_with]));
};

it("commits as the database is set up unless the deployment enabled it", async () => {
  await messageTransaction(db, write("default"));
  await messageTransaction(db, write("disabled"), { enabled: false });
  expect(await committedWith()).toEqual({ default: "on", disabled: "on" });
});

it("commits without waiting for the disk where enabled, and leaves the connection as it was", async () => {
  expect(await messageTransaction(db, write("message"), { enabled: true })).toBe("message");
  expect(await setting()).toBe("on");
  // An ordinary transaction and a durable result on the same connection still wait.
  await db.transaction(write("ordinary"));
  await messageTransaction(db, write("join"), { enabled: true, durable: (label) => label === "join" });
  expect(await committedWith()).toEqual({ message: "off", ordinary: "on", join: "on" });
});

it("leaves the connection as it was after a rollback", async () => {
  const failing = messageTransaction(db, async (tx) => {
    await write("lost")(tx);
    await tx.execute(sql`SET LOCAL synchronous_commit = off`);
    throw new Error("The work failed.");
  }, { enabled: true });
  await expect(failing).rejects.toThrow("The work failed.");
  expect(await setting()).toBe("on");
  expect(await committedWith()).toEqual({});
});
