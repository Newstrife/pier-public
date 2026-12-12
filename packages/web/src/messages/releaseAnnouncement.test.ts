import { describe, expect, it } from "vitest";

import { parseReleaseAnnouncement } from "./releaseAnnouncement.ts";

const announcement = {
  kind: "event",
  by_server: true,
  content: "is live at 45ba7a1, with 4 new pull requests. From Tasks here: T-493 (PR #316), T-495 (PRs #318, #319).",
} as const;

describe("Home release announcements", () => {
  it("keeps the total for the whole build separate from the PRs for each Task here", () => {
    expect(parseReleaseAnnouncement(announcement)).toEqual({
      version: "45ba7a1",
      total: "4",
      tasks: [{ ref: "T-493", prs: "PR #316" }, { ref: "T-495", prs: "PRs #318, #319" }],
    });
  });

  it("recognizes a tagged release and the singular form", () => {
    const content = "is live at v1.4.0-rc.1 (abcdef0), with 1 new pull request. From Tasks here: T-1 (PR #2).";
    expect(parseReleaseAnnouncement({ ...announcement, content })).toEqual({
      version: "v1.4.0-rc.1 (abcdef0)",
      total: "1",
      tasks: [{ ref: "T-1", prs: "PR #2" }],
    });
  });

  it("leaves other messages and unrecognized details in full", () => {
    expect(parseReleaseAnnouncement({ kind: "event", content: announcement.content })).toBeUndefined();
    expect(parseReleaseAnnouncement({ ...announcement, kind: "chat" })).toBeUndefined();
    for (const content of [
      "is live at 45ba7a1, with PR #316 of this Task.",
      "The checks for PR #316 failed.",
      announcement.content.replace("T-495", "another Task"),
      announcement.content + " Also carries a migration.",
    ]) {
      expect(parseReleaseAnnouncement({ ...announcement, content })).toBeUndefined();
    }
  });
});
