import { describe, expect, it } from "vitest";

import type { DayDecisionDto, DayDocDto, DayRecordsResponse } from "@pier/shared/protocol";

import { arrangeRecords, authorsText, mergeProjects, recordProjects, versionsText } from "./todayRecords.ts";

const doc = (ref: string, home: string | null): DayDocDto => ({
  ref, title: ref, status: "working", home, versions: { from: 2, to: 4, count: 2, authors: [{ handle: "max", count: 2 }] }, statuses: [], at: "2026-12-12T09:00:00Z",
});
const decision = (ref: string, home: string | null): DayDecisionDto => ({
  kind: "answered", ref: `${ref}:3`, task: { ref, title: ref, home }, by: "ada", at: "2026-12-12T09:00:00Z", request: null, text: "yes",
});
const records: DayRecordsResponse = {
  since: "2026-12-12T00:00:00Z", until: "2026-12-13T00:00:00Z", truncated: false,
  docs: [doc("D-1", "#dev"), doc("D-2", null)],
  decisions: [decision("T-1", "#dev"), decision("T-2", "#ops")],
};

describe("arrangeRecords", () => {
  it("keeps the records of the project the page is filtered to", () => {
    expect(arrangeRecords(records, "all").docs.map((each) => each.ref)).toEqual(["D-1", "D-2"]);
    expect(arrangeRecords(records, "#dev")).toMatchObject({ docs: [{ ref: "D-1" }], decisions: [{ ref: "T-1:3" }] });
    expect(arrangeRecords(records, "none")).toMatchObject({ docs: [{ ref: "D-2" }], decisions: [] });
    expect(arrangeRecords(undefined, "all")).toEqual({ docs: [], decisions: [] });
  });

  it("offers each project the records name, beside the Tasks', once", () => {
    expect(mergeProjects([{ value: "#dev", label: "#dev" }], recordProjects(records))).toEqual([
      { value: "#dev", label: "#dev" },
      { value: "#ops", label: "#ops" },
      { value: "none", label: "No Home" },
    ]);
  });
});

describe("versionsText", () => {
  it("says the range, and New for a Doc the day made", () => {
    expect(versionsText({ from: 5, to: 6, count: 1, authors: [] })).toBe("v5 → v6");
    expect(versionsText({ from: 0, to: 1, count: 1, authors: [] })).toBe("New · v1");
    expect(versionsText({ from: 0, to: 3, count: 3, authors: [] })).toBe("New · v1 → v3");
  });

  it("counts edits and names their authors, with counts when there are several", () => {
    expect(authorsText({ from: 1, to: 2, count: 1, authors: [{ handle: "max", count: 1 }] })).toBe("1 edit · max");
    expect(authorsText({ from: 1, to: 4, count: 3, authors: [{ handle: "max", count: 2 }, { handle: "tibo", count: 1 }] })).toBe("3 edits · max 2, tibo 1");
  });
});
