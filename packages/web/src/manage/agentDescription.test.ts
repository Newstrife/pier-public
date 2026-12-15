import { describe, expect, it } from "vitest";

import { AGENT_DESCRIPTION_MAX_LENGTH } from "@pier/shared/protocol";

import { descriptionChange, descriptionLength, descriptionTooLong } from "./agentDescription.ts";

describe("the description an agent's Edit form saves", () => {
  it("sends nothing when it is as the form opened with it, whitespace aside", () => {
    expect(descriptionChange("Keeps the log.", "  Keeps the log.\n")).toEqual({});
    expect(descriptionChange(null, "   ")).toEqual({});
  });

  it("does not write back what the form opened with when the agent changed it meanwhile and the owner only changed the model", () => {
    // The form opened with "Old."; the agent then set "New." (the row now shows it); the owner left the field alone.
    const atOpen = "Old.";
    const field = "Old.";
    expect(descriptionChange(atOpen, field)).toEqual({});
  });

  it("sends what the owner wrote, and null when they emptied it", () => {
    expect(descriptionChange("Old.", "New.\r\nSecond line. ")).toEqual({ description: "New.\nSecond line." });
    expect(descriptionChange("Old.", "  ")).toEqual({ description: null });
    expect(descriptionChange(null, "First.")).toEqual({ description: "First." });
  });

  it("counts characters as the server does", () => {
    expect(descriptionLength("  中文 ok  ")).toBe(5);
    expect(descriptionTooLong("x".repeat(AGENT_DESCRIPTION_MAX_LENGTH))).toBe(false);
    expect(descriptionTooLong(`${"x".repeat(AGENT_DESCRIPTION_MAX_LENGTH)}y`)).toBe(true);
  });
});
