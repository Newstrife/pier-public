import { createPgliteDatabase } from "../db/testing.ts";
import { describeMentionAll } from "./mentionAll.scenarios.ts";

describeMentionAll("on PGlite", async () => {
  const database = await createPgliteDatabase();
  return { database, close: () => database.close() };
});
