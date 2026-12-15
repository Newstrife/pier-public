/**
 * When the server asks the daemons how the Tasks' pull requests stand (T-209, T-688): a round every `intervalMs`
 * after the last one ended, and, when GitHub says something changed (github/webhook.ts), a round brought forward.
 *
 * A push only brings the next round forward, to `pushDelayMs` after it came, so that GitHub's own API has caught up
 * with what it just announced. Rounds never overlap: a push while a round runs asks for at most one more after it.
 * Between the end of one round and the start of one a push asked for there are at least `minGapMs`. A round already
 * due sooner than a push would bring it stays where it is, and later pushes never put it off.
 *
 * Pushes are signed but say nothing the server takes on trust, and a signed delivery can be sent again. So rounds
 * brought forward draw on an allowance kept in this process: `burst` at once, then one every `refillMs`. Once it is
 * spent, pushes change nothing and the rounds every `intervalMs` go on as before. It is not stored and not set.
 */

export type PrRoundSource = "timer" | "push";

export interface PrRoundSchedule {
  /** GitHub says something changed: bring the next round forward, if the allowance and the gap let it. */
  soon(): void;
  /** No round starts after this; resolves when the one running has ended. */
  stop(): Promise<void>;
}

export interface PrRoundTimes {
  readonly intervalMs: number;
  readonly pushDelayMs: number;
  readonly minGapMs: number;
  readonly burst: number;
  readonly refillMs: number;
}

export const PUSHED_ROUND_TIMES: Omit<PrRoundTimes, "intervalMs"> = {
  pushDelayMs: 10_000,
  minGapMs: 15_000,
  burst: 5,
  refillMs: 120_000,
};

export function schedulePrRounds(
  options: Partial<PrRoundTimes> & {
    readonly intervalMs: number;
    /** One round. A round that fails is the caller's to log; the next one is scheduled all the same. */
    readonly run: (source: PrRoundSource) => Promise<void>;
    /** Milliseconds, as `Date.now`. */
    readonly now?: () => number;
  },
): PrRoundSchedule {
  const { intervalMs, run } = options;
  const { pushDelayMs, minGapMs, burst, refillMs } = { ...PUSHED_ROUND_TIMES, ...options };
  const now = options.now ?? Date.now;

  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let due: { readonly at: number; readonly source: PrRoundSource } | undefined;
  let running: Promise<void> | undefined;
  let again = false;
  let lastEnd = Number.NEGATIVE_INFINITY;
  let allowance = burst;
  let filledAt = now();

  /** One round brought forward, if any is left. */
  const take = (): boolean => {
    const at = now();
    const gained = Math.floor((at - filledAt) / refillMs);
    if (gained > 0) {
      allowance = Math.min(burst, allowance + gained);
      filledAt = allowance === burst ? at : filledAt + gained * refillMs;
    }
    if (allowance === 0) return false;
    allowance -= 1;
    return true;
  };

  const plan = (at: number, source: PrRoundSource): void => {
    clearTimeout(timer);
    due = { at, source };
    timer = setTimeout(start, Math.max(0, at - now()));
    timer.unref();
  };

  const start = (): void => {
    const source = due?.source ?? "timer";
    timer = undefined;
    due = undefined;
    running = run(source)
      .catch(() => undefined)
      .finally(() => {
        running = undefined;
        lastEnd = now();
        if (stopped) return;
        if (again) {
          again = false;
          plan(lastEnd + Math.min(minGapMs, intervalMs), "push");
        } else {
          plan(lastEnd + intervalMs, "timer");
        }
      });
  };

  plan(now() + intervalMs, "timer");

  return {
    soon() {
      if (stopped) return;
      if (running !== undefined) {
        if (!again && take()) again = true;
        return;
      }
      const at = Math.max(now() + pushDelayMs, lastEnd + minGapMs);
      if (due !== undefined && due.at <= at) return;
      if (!take()) return;
      plan(at, "push");
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
      await running;
    },
  };
}
