import { expect, it } from "vitest";
import { queryPhase } from "./queryPhase.ts";

it.each([
  ["begin", "begin"],
  ["  COMMIT; ", "commit"],
  ["rollback", "rollback"],
  ["SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", "advisory_lock"],
  ["select pg_advisory_xact_lock_shared(1)", "advisory_lock"],
  ['select "id" from "docs" for share', "row_lock"],
  ["SELECT * FROM tasks FOR NO KEY UPDATE", "row_lock"],
  ["select id from runs for\nupdate skip locked", "row_lock"],
  ["select id from runs for key share", "row_lock"],
  [`select 'for update' as "for share", 'pg_advisory_xact_lock(1)'`, "read"],
  ['select * from "read_states"', "read"],
  ['insert into "read_states" ("last_read_seq") values ($1) on conflict do nothing', "read_state_write"],
  ["UPDATE read_states SET last_read_seq = $1", "read_state_write"],
  ["insert into read_states_copy select * from read_states", "write"],
  ["update messages set content = $1", "write"],
  ["delete from messages where id = $1", "write"],
  ["with changed as (delete from messages returning *) select * from changed", "unknown"],
  ["select 1; commit", "unknown"],
  ["select /* for update */ 1", "unknown"],
  ["select $$for share$$", "unknown"],
  ["savepoint sp1", "unknown"],
])("labels %s as %s", (sql, phase) => {
  expect(queryPhase(sql)).toBe(phase);
});
