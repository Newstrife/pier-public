import { describe, expect, it } from "vitest";

import { returnTarget } from "./activityReturn.ts";

describe("returning to Activity", () => {
  it("brings back the opened row, or the one now in its place", () => {
    expect(returnTarget({ target: "D-3", index: 1 }, ["T-1", "D-3", "T-9"])).toBe("D-3");
    expect(returnTarget({ target: "D-3", index: 1 }, ["T-1", "T-9"])).toBe("T-9");
    expect(returnTarget({ target: "D-3", index: 4 }, ["T-1", "T-9"])).toBe("T-9");
    expect(returnTarget({ target: "D-3", index: -1 }, ["T-1"])).toBe("T-1");
    expect(returnTarget({ target: "D-3", index: 0 }, [])).toBeUndefined();
  });
});
