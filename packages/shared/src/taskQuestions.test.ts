import { describe, expect, it } from "vitest";

import { answerOfQuestions, waitingQuestionLines, type TaskWaitingQuestion } from "./protocol/index.ts";

const questions: TaskWaitingQuestion[] = [
  { text: "Merge PR #312 now?", options: [{ text: "Merge now" }, { text: "After I add screenshots" }] },
  { text: "Which docs change?", multi: true, options: [{ text: "pier manual" }, { text: "D-2" }, { text: "A, B" }] },
  { text: "Deploy after merging?", options: [{ text: "Deploy now", detail: "v50 deploys right after" }, { text: "Not yet" }] },
];

describe("waitingQuestionLines", () => {
  it("numbers the questions, says whether one or any may be chosen, and quotes each option with its detail", () => {
    expect(waitingQuestionLines(questions)).toEqual([
      "1. Merge PR #312 now? (choose one)",
      '   - "Merge now"',
      '   - "After I add screenshots"',
      "2. Which docs change? (choose any)",
      '   - "pier manual"',
      '   - "D-2"',
      '   - "A, B"',
      "3. Deploy after merging? (choose one)",
      '   - "Deploy now": v50 deploys right after',
      '   - "Not yet"',
    ]);
  });
});

describe("answerOfQuestions", () => {
  it("writes one numbered line per question: the question, each choice quoted, then their own words after other:", () => {
    expect(
      answerOfQuestions(questions, [{ chosen: ["Merge now"] }, { chosen: ["D-2", "pier manual"], other: " the API doc " }, { chosen: [], other: 'wait for "v2"' }]),
    ).toBe(
      [
        '1. Merge PR #312 now? → "Merge now"',
        '2. Which docs change? → "pier manual", "D-2"; other: "the API doc"',
        '3. Deploy after merging? → other: "wait for \\"v2\\""',
      ].join("\n"),
    );
  });

  it("keeps an option with a comma apart from two options, in the order they were offered", () => {
    const one = answerOfQuestions([questions[1]!], [{ chosen: ["A, B"] }]);
    const two = answerOfQuestions([{ text: "Which?", multi: true, options: [{ text: "A" }, { text: "B" }] }], [{ chosen: ["B", "A"] }]);
    expect(one).toBe('1. Which docs change? → "A, B"');
    expect(two).toBe('1. Which? → "A", "B"');
  });

  it("says a question has no answer when nothing was chosen or written, and ignores choices that were not offered", () => {
    expect(answerOfQuestions(questions.slice(0, 1), [{ chosen: ["Something else"], other: "  " }])).toBe("1. Merge PR #312 now? → (no answer)");
    expect(answerOfQuestions(questions.slice(0, 1), [])).toBe("1. Merge PR #312 now? → (no answer)");
  });

  it("escapes line breaks in their own words, so each question stays on one line", () => {
    expect(answerOfQuestions(questions.slice(0, 1), [{ chosen: [], other: "first\nsecond" }])).toBe('1. Merge PR #312 now? → other: "first\\nsecond"');
  });
});
