import { parseArgs } from "node:util";

import { describe, expect, it } from "vitest";

import { waitingOfferOf } from "./taskQuestions.ts";

/** The offer `pier task block` reads from these arguments, in the order given. */
const offer = (...args: string[]) =>
  waitingOfferOf(
    parseArgs({
      args,
      tokens: true,
      allowPositionals: true,
      options: {
        option: { type: "string", multiple: true },
        question: { type: "string", multiple: true },
        multi: { type: "boolean", multiple: true },
        detail: { type: "string", multiple: true },
        reason: { type: "string" },
      },
    }).tokens,
  );

describe("waitingOfferOf", () => {
  it("reads one question's ready answers from --option alone, as before, with a detail under the option before it", () => {
    expect(offer("T-1", "--reason", "Which first?", "--option", "A first", "--detail", "faster", "--option", "B first")).toEqual({
      options: [{ text: "A first", detail: "faster" }, { text: "B first" }],
      questions: [],
    });
  });

  it("gives each --question the options that follow it, and --multi to the question before it", () => {
    expect(
      offer(
        "--question", "Merge now?", "--option", "Yes", "--option", "After CI", "--detail", "about 10 min",
        "--question", "Which docs?", "--option", "README", "--multi", "--option", "manual",
      ),
    ).toEqual({
      options: [],
      questions: [
        { text: "Merge now?", options: [{ text: "Yes" }, { text: "After CI", detail: "about 10 min" }] },
        { text: "Which docs?", multi: true, options: [{ text: "README" }, { text: "manual" }] },
      ],
    });
  });

  it("keeps Markdown with its question and a short explanation with its option", () => {
    const detail = "**Draft**\n\n```\nA -> B\n```";
    expect(offer(
      "--question", "Use it?", "--detail", detail, "--option", "Yes", "--detail", "I will publish it.", "--option", "No",
      "--question", "Where?", "--multi", "--detail", "Pick all that apply.", "--option", "README", "--option", "Manual",
    ).questions).toEqual([
      { text: "Use it?", detail, options: [{ text: "Yes", detail: "I will publish it." }, { text: "No" }] },
      { text: "Where?", multi: true, detail: "Pick all that apply.", options: [{ text: "README" }, { text: "Manual" }] },
    ]);
  });

  it("rejects misplaced or repeated details", () => {
    for (const args of [
      ["--detail", "why"],
      ["--question", "Which?", "--detail", "why", "--multi", "--detail", "again"],
      ["--option", "Yes", "--detail", "why", "--detail", "again"],
      ["--option", "Yes", "--reason", "x", "--detail", "why"],
      ["--question", "Which?", "--option", "Yes", "--multi", "--detail", "why"],
    ]) expect(() => offer(...args)).toThrow(/--detail right after the --question or --option/);
  });

  it("refuses an --option before the first --question and a --multi with nothing to belong to", () => {
    expect(() => offer("--option", "Yes", "--question", "Merge?", "--option", "No")).toThrow(/after the --question it belongs to/);
    expect(() => offer("--multi", "--question", "Which?")).toThrow(/--multi goes after the --question/);
  });
});
