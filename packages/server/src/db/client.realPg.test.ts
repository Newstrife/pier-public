import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createRealPgDatabase, type RealPgDatabase } from "./testing.ts";

let postgres: RealPgDatabase;
beforeAll(async () => { postgres = await createRealPgDatabase(); });
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { await postgres.drop(); });

it("keeps serving queries after successive idle connections are lost", async () => {
  const { db } = postgres.connect({ maxConnections: 1 });
  const observer = postgres.connect().db;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const backend = async () => {
    const result = await db.execute(sql`SELECT pg_backend_pid() AS pid`) as { rows: { pid: number }[] };
    return result.rows[0]!.pid;
  };

  let pid = await backend();
  for (let round = 1; round <= 2; round++) {
    // The query has returned its client to the pool. Only disconnect that idle backend.
    const result = await observer.execute(sql`
      SELECT pg_terminate_backend(pid) AS terminated FROM pg_stat_activity
      WHERE datname = current_database() AND pid = ${pid} AND state = 'idle'
    `);
    expect(result).toMatchObject({ rows: [{ terminated: true }] });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(round));
    expect(warn).toHaveBeenLastCalledWith("An idle database connection was lost.");
    const next = await backend();
    expect(next).not.toBe(pid);
    pid = next;
  }
});

it("propagates a transaction error without replaying the write", async () => {
  const { db } = postgres.connect();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await db.execute(sql`CREATE TABLE attempts (id integer GENERATED ALWAYS AS IDENTITY)`);
  await expect(db.transaction(async (tx) => {
    await tx.execute(sql`INSERT INTO attempts DEFAULT VALUES`);
    await tx.execute(sql`SELECT 1/0`);
  })).rejects.toMatchObject({ cause: { code: "22012" } });

  // The row rolls back, but each attempted insert consumes an identity value.
  await db.execute(sql`INSERT INTO attempts DEFAULT VALUES`);
  expect(await db.execute(sql`SELECT id FROM attempts`)).toMatchObject({ rows: [{ id: 2 }] });
  expect(warn).not.toHaveBeenCalled();
});
