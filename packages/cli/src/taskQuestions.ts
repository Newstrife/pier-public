/**
 * What `pier task block` offers with an answer, read from its flags in the order given (T-473): ready answers
 * (`--option`) for the one question its reason asks, or several questions (`--question`), each with the options
 * that follow it. `--multi` lets any number of the last question's options be chosen. A `--detail` describes
 * the question or option just before it.
 */

import type { TaskWaitingOption, TaskWaitingQuestion } from "@pier/shared/protocol";

import { UsageError } from "./api.ts";

/** The flags of `parseArgs`' tokens that this reads; any other token is passed over. */
export interface OfferToken {
  readonly kind: string;
  readonly name?: string | undefined;
  readonly value?: string | undefined;
}

export interface WaitingOffer {
  readonly options: TaskWaitingOption[];
  readonly questions: TaskWaitingQuestion[];
}

interface Building {
  text: string;
  detail?: string;
  multi: boolean;
  options: TaskWaitingOption[];
}

export function waitingOfferOf(tokens: readonly OfferToken[]): WaitingOffer {
  const options: TaskWaitingOption[] = [];
  const questions: Building[] = [];
  let previous: string | undefined;
  for (const token of tokens) {
    if (token.kind !== "option" || token.name === undefined) continue;
    const name = token.name;
    if (name === "question") {
      if (options.length > 0) throw new UsageError("Put each --option after the --question it belongs to, or ask one question with --option alone.");
      questions.push({ text: token.value ?? "", multi: false, options: [] });
    } else if (name === "option") {
      (questions.at(-1)?.options ?? options).push({ text: token.value ?? "" });
    } else if (name === "multi") {
      const question = questions.at(-1);
      if (question === undefined) throw new UsageError("--multi goes after the --question whose options may all be chosen.");
      question.multi = true;
    } else if (name === "detail") {
      const question = questions.at(-1);
      const list = question?.options ?? options;
      const last = list.at(-1);
      if (previous === "option" && last !== undefined) {
        list[list.length - 1] = { ...last, detail: token.value ?? "" };
      } else if (question && (previous === "question" || previous === "multi") && !last && question.detail === undefined) {
        question.detail = token.value ?? "";
      } else {
        throw new UsageError("Put one --detail right after the --question or --option it explains.");
      }
    }
    previous = name;
  }
  return {
    options,
    questions: questions.map(({ multi, ...question }) => ({ ...question, ...(multi ? { multi: true as const } : {}) })),
  };
}
