// Recognise the single statements Pier sends through node-postgres. Keep only a fixed label,
// never the text, parameters or even an identifier from the query. A locking statement does
// not tell us whether Postgres actually waited for a lock.
export type QueryPhase = "begin" | "commit" | "rollback" | "advisory_lock" | "row_lock" | "read_state_write" | "read" | "write" | "unknown";

export function queryPhase(text: string): QueryPhase {
  const sql = text.trim().replace(/;$/, "");
  // Leave batches, comments, dollar quoting and unfamiliar shapes (including CTEs) unclassified.
  if (/;|--|\/\*|\$(?:[a-z_]\w*)?\$/i.test(sql)) return "unknown";
  if (/^begin\b/i.test(sql)) return "begin";
  if (/^commit$/i.test(sql)) return "commit";
  if (/^rollback$/i.test(sql)) return "rollback";
  if (/^select\b/i.test(sql)) {
    // Avoid copying ordinary reads. Skip quoted strings and identifiers on possible matches.
    if (!/\b(?:pg_advisory_xact_lock|for\s)/i.test(sql)) return "read";
    const statement = sql.replace(/'[^']*'|"[^"]*"/g, "?");
    if (/\bpg_advisory_xact_lock(?:_shared)?\s*\(/i.test(statement)) return "advisory_lock";
    if (/\bfor\s+(?:(?:no\s+key\s+)?update|(?:key\s+)?share)\b/i.test(statement)) return "row_lock";
    return "read";
  }
  // read_states holds read cursors and also such things as whether the reader follows a thread.
  if (/^(?:insert\s+into|update|delete\s+from)\s+(?:"read_states"|read_states)(?=\s|\(|$)/i.test(sql)) return "read_state_write";
  if (/^(?:insert\s+into|update|delete\s+from)\s+/i.test(sql)) return "write";
  return "unknown";
}
