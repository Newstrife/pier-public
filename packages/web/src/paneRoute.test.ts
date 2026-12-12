import { describe, expect, it } from "vitest";
import { detailHash, paneHref, paneRoute, traceHash } from "./paneRoute.ts";

describe("Workspace pane links", () => {
  const id = "db0bd255-3a54-44fa-aea3-b652967eaa17";
  it("keeps existing Task and thread links and leaves standalone pages alone", () => {
    for (const base of ["#/board", "#/activity", "#/inbox", "#/c/general"]) {
      const hash = base + "?task=T-8";
      expect(paneHref(base, "#/t/T-8")).toBe(hash);
      expect(paneRoute(hash)).toMatchObject({ base, open: true, task: "T-8" });
    }
    for (const base of ["#/c/general", "#/dm/keel"]) {
      const hash = base + "%3A7?m=2";
      expect(paneHref(base, hash)).toBe(hash);
      expect(paneRoute(hash)).toMatchObject({ open: true, base });
      expect(paneRoute(base + "?details=1")).toMatchObject({ open: true, base });
    }
    expect(paneRoute("#/t/T-8").open).toBe(false);
    expect(paneRoute("#/d/D-2").open).toBe(false);
  });

  it("recovers the source, the destination section or reply and the trace after a reload", () => {
    const base = "#/d/D-9?section=a";
    const doc = detailHash(base, "#/d/D-2?section=x%20y");
    expect(paneRoute(traceHash(doc, id))).toMatchObject({
      base, trace: id, withoutTrace: doc, detail: { kind: "doc", ref: "D-2", section: "x y" },
    });
    expect(paneRoute(paneHref("#/activity", "#/c/desk%3A3?m=2")!)).toMatchObject({
      base: "#/activity", detail: { target: "#desk:3", message: 2 },
    });
    expect(paneRoute(paneHref(base, "#/t/T-8")!)).toMatchObject({ base, task: "T-8", detail: undefined });
    expect(paneRoute(traceHash("#/board?task=T-8", id))).toMatchObject({
      base: "#/board", task: "T-8", trace: id, withoutTrace: "#/board?task=T-8",
    });
  });

  it("ignores invalid or nested destinations and unrelated pages", () => {
    for (const hash of ["#/board?trace=broken", "#/board?pane=//example.org", "#/activity?pane=/t/nope",
      "#/activity?pane=/c/general%3Fdetails%3D1", "#/settings?pane=/d/D-2"]) {
      expect(paneRoute(hash).open).toBe(false);
    }
    expect(paneHref("#/board", "https://example.org")).toBeUndefined();
  });
});
