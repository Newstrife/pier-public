/**
 * Several questions asked at once with an answer (T-473): how they read as text, where an agent reads them (the
 * workroom event that asks, the Task's block, `pier task show`), and the one answer text that a person's choices
 * become. The answer stays text, like any answer: numbered as the questions are, each choice quoted on its own.
 */

import type { TaskWaitingQuestion } from "./tasks.ts";

/** A quoted choice or answer: escaped, so that two choices never read as one, nor one as two. */
const quote = (text: string): string => JSON.stringify(text);

/** Prefix every line so even a blank line or a complete example card stays inside the detail. */
export const QUESTION_DETAIL_PREFIX = "   | ";

/** The questions as lines of text, numbered from 1, each with its options and whether one or any may be chosen. */
export function waitingQuestionLines(questions: readonly TaskWaitingQuestion[]): string[] {
  return questions.flatMap((question, index) => [
    `${index + 1}. ${question.text} (${question.multi === true ? "choose any" : "choose one"})`,
    ...(question.detail?.split("\n").map((line) => QUESTION_DETAIL_PREFIX + line) ?? []),
    ...question.options.map((option) => `   - ${quote(option.text)}${option.detail === undefined ? "" : `: ${option.detail}`}`),
  ]);
}

/** What whoever is asked chose for one question: options by their text, and what they wrote of their own. */
export interface WaitingQuestionPick {
  readonly chosen: readonly string[];
  /** Their own words, when they wrote any. */
  readonly other?: string | undefined;
}

/**
 * The answer that the choices for each question make, one numbered line each: the question, then each chosen option
 * quoted, then what they wrote of their own, quoted after `other:`. A question with nothing chosen says so.
 */
export function answerOfQuestions(questions: readonly TaskWaitingQuestion[], picks: readonly (WaitingQuestionPick | undefined)[]): string {
  return questions
    .map((question, index) => {
      const pick = picks[index];
      const chosen = question.options.filter((option) => pick?.chosen.includes(option.text) === true).map((option) => quote(option.text));
      const other = pick?.other?.trim() ?? "";
      const said = [...(chosen.length === 0 ? [] : [chosen.join(", ")]), ...(other === "" ? [] : [`other: ${quote(other)}`])];
      return `${index + 1}. ${question.text} → ${said.length === 0 ? "(no answer)" : said.join("; ")}`;
    })
    .join("\n");
}
