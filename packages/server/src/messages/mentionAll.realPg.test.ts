import { createRealPgDatabase } from "../db/testing.ts";
import { describeMentionAll } from "./mentionAll.scenarios.ts";

describeMentionAll("on a real Postgres server", async () => {
  const server = await createRealPgDatabase();
  return { database: server.connect({ maxConnections: 8 }), close: () => server.drop() };
});
