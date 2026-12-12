import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { messages } from "../db/schema.ts";
import { createRealPgDatabase, seedWorkspace, type RealPgDatabase } from "../db/testing.ts";
import { containsAny, messageContainsAny, unspelled } from "./refs.ts";

/**
 * Freeze the pre-index SQL independently so a change to the normalization or index cannot change the oracle. It
 * admits `T-20` and `T-2:7` for `T-2`, which `linesReferring` then left out after the limit (T-412); `holds` is that
 * check, written again here.
 */
function originalContainsAny(forms: readonly string[]): SQL {
  const column = sql`${messages.content}`;
  const plain = sql`regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(${column}, ${"\\\\([!-/:-@[-`{-~])"}, '\\1', 'g'),
    '&#0*45;|&#[xX]0*2[dD];|&hyphen;|&dash;', '-', 'g'),
    '&#0*58;|&#[xX]0*3[aA];|&colon;', ':', 'g'),
    '&#0*35;|&#[xX]0*23;|&num;', '#', 'g'),
    '&#0*43;|&#[xX]0*2[bB];|&plus;', '+', 'g')`;
  const contains = (text: SQL) => or(...forms.map((form) => sql`strpos(${text}, ${form}) > 0`));
  return or(contains(column), and(or(sql`strpos(${column}, ${"\\"}) > 0`, sql`strpos(${column}, '&') > 0`), contains(plain))) as SQL;
}

/** True when `content` holds one of `forms` not followed by a digit or by `:` and a digit, as the page reads it. */
function holds(content: string, forms: readonly string[]): boolean {
  const plain = unspelled(content);
  return forms.some((form) => {
    for (let at = plain.indexOf(form); at !== -1; at = plain.indexOf(form, at + 1)) {
      if (!/^(?:\d|:\d)/.test(plain.slice(at + form.length))) return true;
    }
    return false;
  });
}

describe("indexed back-reference candidates against the original substring query", () => {
  let server: RealPgDatabase;
  let database: Database;
  let channelId: string;
  let senderId: string;
  beforeAll(async () => {
    server = await createRealPgDatabase();
    database = server.connect();
    const fixture = await database.db.transaction(seedWorkspace);
    channelId = fixture.channelId;
    senderId = fixture.ownerId;
  });
  afterAll(async () => { await server.drop(); });

  const candidates = (predicate: SQL) => database.db.select({ seq: messages.convSeq }).from(messages)
    .where(and(eq(messages.kind, "chat"), predicate)).orderBy(desc(messages.convSeq)).limit(2_000);

  /** What the original query admits that `holds` keeps, the first 2,000 of them: the candidates as they should be. */
  const expectedCandidates = async (forms: readonly string[]) => {
    const all = await database.db.select({ seq: messages.convSeq, content: messages.content }).from(messages)
      .where(and(eq(messages.kind, "chat"), originalContainsAny(forms))).orderBy(desc(messages.convSeq));
    return { admitted: all.length, kept: all.filter((row) => holds(row.content, forms)).slice(0, 2_000).map(({ seq }) => ({ seq })) };
  };

  it("keeps every text that holds the reference, and no longer number, for each spelling, alias and reference kind", async () => {
    const forms = [
      "T-2", "T-2:7", "D-2", "D-2:7", "#dev:1", "#dev:1:3", "#old_name-2:1",
      "#123:9", "#dm:1", "dm:1+b:2", "dm:a+b:2", "dm:a+b:2:3",
      "dm:a+dm:1", "dm:1+z:2", "#" + "a".repeat(32) + ":999999999999999",
    ];
    const spellings = [
      ["-", ":", "#", "+"], ["\\-", "\\:", "\\#", "\\+"], ["&#045;", "&#058;", "&#035;", "&#043;"],
      ["&#X002D;", "&#x003a;", "&#X023;", "&#x02B;"], ["&hyphen;", "&colon;", "&num;", "&plus;"],
      ["&dash;", "\\&#58;", "\\&num;", "\\&#x2b;"],
    ];
    const texts = ["No reference.", "#dm:1+b:2", "dm:a+dm:1+z:2", "#dev:1T-2D-2", "####dev:1", "T-200000000000000000000"];
    for (const form of forms) {
      for (const spelling of spellings) {
        const rendered = form.replace(/[-:#+]/g, (ch) => spelling["-:#+".indexOf(ch)]!);
        texts.push(rendered, "url/" + rendered + "00", "`" + rendered + "`", rendered + ":3", "> " + rendered);
      }
    }
    await database.db.insert(messages).values(texts.map((content, index) => ({
      conversationId: channelId, senderId, convSeq: index + 1, kind: "chat" as const, content,
    })));
    for (const alternatives of [...forms.map((form) => [form]), ["#dev:1", "#old_name-2:1"]]) {
      const { admitted, kept } = await expectedCandidates(alternatives);
      expect(kept.length, alternatives.join(", ")).toBeGreaterThan(0);
      expect(kept.length, alternatives.join(", ")).toBeLessThan(admitted);
      expect(await candidates(messageContainsAny(new Set(alternatives))), alternatives.join(", ")).toEqual(kept);
      // The same check without the index, as Docs are found.
      expect(await candidates(containsAny(sql`${messages.content}`, new Set(alternatives))), alternatives.join(", ")).toEqual(kept);
    }
  });

  it("rechecks the full DM and the whole number before the 2,000-candidate limit, so newer look-alikes crowd out nothing", async () => {
    await database.db.execute(sql`INSERT INTO messages (conversation_id, sender_id, conv_seq, kind, content)
      SELECT ${channelId}::uuid, ${senderId}::uuid, n + 10000, 'chat',
        CASE WHEN n > 4004 THEN 'T-' || (10 + n % 10) || ' and T-1:' || n WHEN n > 2002 THEN 'dm:other+z:42' WHEN n > 2 THEN 'dm:a+z:420' ELSE 'dm:a+z:42 for T-1' END
      FROM generate_series(1, 6006) AS n`);
    for (const forms of [["dm:a+z:42"], ["T-1"]]) {
      // The original query fills its 2,000 with look-alikes newer than the two that refer.
      expect(await candidates(originalContainsAny(forms))).not.toContainEqual({ seq: 10001 });
      const { kept } = await expectedCandidates(forms);
      expect(kept).toEqual([{ seq: 10002 }, { seq: 10001 }]);
      expect(await candidates(messageContainsAny(new Set(forms))), forms[0]).toEqual(kept);
      expect(await candidates(containsAny(sql`${messages.content}`, new Set(forms))), forms[0]).toEqual(kept);
    }

    // A selective lookup should use the expression index with PostgreSQL's ordinary planner settings.
    await database.db.execute(sql`VACUUM ANALYZE messages`);
    const selective = candidates(messageContainsAny(new Set(["T-919"])));
    const plan = await database.db.execute(sql`EXPLAIN ${selective}`) as { rows: { "QUERY PLAN": string }[] };
    expect(plan.rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain("Bitmap Index Scan on idx_messages_chat_ref_keys");
  });
});
