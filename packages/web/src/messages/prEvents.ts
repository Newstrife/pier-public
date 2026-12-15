/**
 * What Pier server says of a Task's pull requests in its workroom (server `tasks/prWatch.ts`), read back from the
 * event's text so a run of them can fold into one row that says where each pull request stands now. Both the
 * current wording and the longer one said before T-706 are read, so older timelines fold too.
 */

export type PrEvent =
  | { readonly kind: "watch"; readonly pr: string }
  | { readonly kind: "checks"; readonly pr: string; readonly head: string; readonly pass: true; readonly count: number }
  | { readonly kind: "checks"; readonly pr: string; readonly head: string; readonly pass: false; readonly failed: string }
  | { readonly kind: "review"; readonly pr: string; readonly head: string; readonly review: string; readonly outcome: string; readonly found: boolean }
  | { readonly kind: "merged"; readonly pr: string; readonly commit: string }
  | { readonly kind: "closed"; readonly pr: string; readonly head: string };

const PR = String.raw`([\w.-]+\/[\w.-]+#\d+)`;
const SHA = "([0-9a-f]{7,40})";

const WATCH = new RegExp(`^(?:watches ${PR}|sees ${PR} open again and watches it) (?:for |\\()`);
const PASS = new RegExp(`^${PR}: checks pass (?:again )?at ${SHA} \\((\\d+)/\\d+\\)`);
const PASS_BEFORE = new RegExp(`^sees the checks on ${PR} pass (?:again )?at ${SHA}(?:, after failing)?: (?:the (1) check|all (\\d+) checks)`);
const FAIL = new RegExp(`^${PR}: checks fail (?:again )?at ${SHA}(?:, after passing)?\\. Failed: (.+)\\.$`);
const FAIL_BEFORE = new RegExp(`^sees the checks on ${PR} fail (?:again )?at ${SHA}(?:, after passing)?: (.+)\\.$`);
const REVIEW = new RegExp(`^${PR}: Codex (code|security) review at ${SHA} (found nothing|found something|is done|ended as [\\w-]+)`);
const REVIEW_BEFORE = new RegExp(`^sees Codex's (code|security) review of ${PR} at ${SHA}: it (found nothing|found something|is done|ended as [\\w-]+)`);
const MERGED = new RegExp(`^(?:sees )?${PR} merged as ${SHA}`);
const CLOSED = new RegExp(`^(?:sees )?${PR} closed without (?:being merged|merging), at ${SHA}`);

const short = (sha: string): string => sha.slice(0, 7);

/** What a pull request event of Pier server's says, or undefined for any other text. */
export function parsePrEvent(content: string): PrEvent | undefined {
  let match = WATCH.exec(content);
  if (match) return { kind: "watch", pr: (match[1] ?? match[2])! };
  if ((match = PASS.exec(content))) return { kind: "checks", pr: match[1]!, head: short(match[2]!), pass: true, count: Number(match[3]) };
  if ((match = PASS_BEFORE.exec(content))) {
    return { kind: "checks", pr: match[1]!, head: short(match[2]!), pass: true, count: Number(match[3] ?? match[4]) };
  }
  if ((match = FAIL.exec(content) ?? FAIL_BEFORE.exec(content))) {
    // Names said before T-706 carry "(failure)", which the line says already.
    return { kind: "checks", pr: match[1]!, head: short(match[2]!), pass: false, failed: match[3]!.replaceAll(" (failure)", "") };
  }
  if ((match = REVIEW.exec(content))) return review(match[1]!, match[3]!, match[2]!, match[4]!);
  if ((match = REVIEW_BEFORE.exec(content))) return review(match[2]!, match[3]!, match[1]!, match[4]!);
  if ((match = MERGED.exec(content))) return { kind: "merged", pr: match[1]!, commit: short(match[2]!) };
  if ((match = CLOSED.exec(content))) return { kind: "closed", pr: match[1]!, head: short(match[2]!) };
  return undefined;
}

function review(pr: string, head: string, kind: string, outcome: string): PrEvent {
  return { kind: "review", pr, head: short(head), review: kind, outcome: outcome === "is done" ? "done" : outcome, found: outcome === "found something" };
}

/** One part of a pull request's state: `bad` needs looking at, `good` is through. */
export interface PrPart {
  readonly text: string;
  readonly tone: "good" | "bad" | "plain";
}

export interface PrState {
  /** `PR #n`, with the repository only when the group names more than one. */
  readonly label: string;
  /** Its latest head, short, while it is open. */
  readonly head?: string | undefined;
  readonly parts: readonly PrPart[];
}

/**
 * Where each pull request of these events stands after the last of them, in the order they first appear: merged or
 * closed; otherwise its latest head, the checks last said (with their head when that is an older one) and Codex's
 * reviews of the latest head.
 */
export function prStates(events: readonly PrEvent[]): PrState[] {
  const byPr = new Map<string, PrEvent[]>();
  for (const event of events) byPr.set(event.pr, [...(byPr.get(event.pr) ?? []), event]);
  const repos = new Set([...byPr.keys()].map((pr) => pr.split("#")[0]));
  return [...byPr].map(([pr, mine]) => {
    const label = repos.size > 1 ? pr : `PR #${pr.split("#")[1]}`;
    const end = mine.findLast((event) => event.kind === "merged" || event.kind === "closed" || event.kind === "watch");
    if (end?.kind === "merged") return { label, parts: [{ text: `merged as ${end.commit}`, tone: "good" }] };
    if (end?.kind === "closed") return { label, parts: [{ text: `closed without merging @${end.head}`, tone: "bad" }] };
    const parts: PrPart[] = [];
    const head = mine.findLast((event) => event.kind === "checks" || event.kind === "review");
    const latest = head === undefined || !("head" in head) ? undefined : head.head;
    const checks = mine.findLast((event) => event.kind === "checks");
    if (checks?.kind === "checks") {
      const at = checks.head === latest ? "" : ` @${checks.head}`;
      parts.push(checks.pass ? { text: `checks ${checks.count}/${checks.count} pass${at}`, tone: "good" } : { text: `checks fail${at}: ${checks.failed}`, tone: "bad" });
    }
    const reviews = new Map<string, Extract<PrEvent, { kind: "review" }>>();
    for (const event of mine) if (event.kind === "review" && event.head === latest) reviews.set(event.review, event);
    if (reviews.size > 0) {
      const found = [...reviews.values()].some((each) => each.found);
      const said = [...reviews.values()].map((each) => `${each.review} ${each.outcome}`).join(", ");
      parts.push({ text: `Codex: ${said}`, tone: found ? "bad" : [...reviews.values()].every((each) => each.outcome === "found nothing" || each.outcome === "done") ? "good" : "plain" });
    }
    if (parts.length === 0) parts.push({ text: "watched", tone: "plain" });
    return { label, head: latest, parts };
  });
}

/** The same as one line of text, for the folded row's accessible name and tests. */
export function describePrStates(states: readonly PrState[]): string {
  return states.map((state) => [`${state.label}${state.head === undefined ? "" : ` @${state.head}`}`, ...state.parts.map((part) => part.text)].join(" · ")).join("; ");
}
