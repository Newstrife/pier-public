/** What `pier doc list` prints. */

import type { DocDto, DocsResponse } from "@pier/shared/protocol";

import { table } from "./format.ts";

/** At most this many characters of a Doc's status line `pier doc list` prints, the last being `…` when it was cut. */
export const LISTED_STATUS_LINE_MAX = 100;

const docRow = (doc: DocDto): string[] => [doc.ref, `v${doc.version}`, doc.status, doc.home === null ? "" : doc.home.target, doc.title];

function shortened(text: string): string {
  const characters = Array.from(text);
  return characters.length <= LISTED_STATUS_LINE_MAX ? text : `${characters.slice(0, LISTED_STATUS_LINE_MAX - 1).join("").replace(/…$/, "").trimEnd()}…`;
}

/** The Doc's row, then its status line (T-557) under its title, when it has one. */
function withStatusLine(line: string, doc: DocDto): string[] {
  if (doc.status_line == null) return [line];
  const titleAt = line.endsWith(doc.title) ? line.length - doc.title.length : 2;
  return [line, `${" ".repeat(titleAt)}${shortened(doc.status_line)}`];
}

/**
 * `pier doc list`: a table of the Docs, newest first, each Doc's status line under its title. Once any of them is
 * in a folder, they are grouped under their folders, in the folders' order, and those in none come last under
 * "(no folder)".
 */
export function formatDocs(response: DocsResponse, listed: { readonly archived?: boolean; readonly folder?: string | undefined } = {}): string {
  if (response.docs.length === 0) {
    const what = listed.archived === true ? "No archived Docs" : "No Docs";
    return listed.folder === undefined ? `${what}.` : `${what} in ${listed.folder}.`;
  }
  if (response.docs.every((doc) => doc.folder == null)) {
    const lines = table(response.docs.map(docRow)).split("\n");
    return response.docs.flatMap((doc, index) => withStatusLine(lines[index] ?? "", doc)).join("\n");
  }

  const folders = [...new Set(response.docs.map((doc) => doc.folder ?? null))].toSorted((a, b) =>
    a === null ? 1 : b === null ? -1 : a < b ? -1 : a > b ? 1 : 0,
  );
  // One table, so that the columns line up across the groups; each group's heading is put in before its rows.
  const rows = folders.flatMap((folder) =>
    response.docs.filter((doc) => (doc.folder ?? null) === folder).map((doc) => ({ folder, doc, cells: ["", ...docRow(doc)] })),
  );
  const lines = table(rows.map((entry) => entry.cells)).split("\n");
  return rows
    .flatMap((entry, index) => [
      ...(index === 0 || rows[index - 1]?.folder !== entry.folder ? [entry.folder === null ? "(no folder)" : `${entry.folder}/`] : []),
      ...withStatusLine(lines[index] ?? "", entry.doc),
    ])
    .join("\n");
}
