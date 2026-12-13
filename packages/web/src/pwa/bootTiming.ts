/**
 * Startup timing kept on this device only (T-579).
 *
 * Each full page load records how long its stages took, counted in milliseconds from the start of
 * the navigation: the HTML's first and last byte, the entry script starting, the first render,
 * `/api/me` answering, and the first moment the view shows content rather than "Loading…".
 * Coming back from the background without a reload is recorded separately with the time spent
 * hidden, so a launch that only resumed a kept process can be told from one that loaded the page
 * again. Nothing leaves the device: the records stay in `localStorage` until copied from Settings.
 *
 * The time iOS spends starting the app's process, before the navigation begins, is invisible to
 * the page and is not part of any number here.
 */

export const BOOT_TIMING_STORAGE_KEY = "pier.bootTiming";
export const BOOT_RECORD_LIMIT = 30;
export const RESUME_RECORD_LIMIT = 30;
/** A view that still shows no content after this long is recorded without a readable time. */
export const READABLE_TIMEOUT_MS = 30_000;

export interface BootRecord {
  /** When the navigation started, epoch milliseconds. */
  readonly at: number;
  /** Opened from the Home Screen (`display-mode: standalone`). */
  readonly standalone: boolean;
  /** A service worker answered this page's requests. */
  readonly controlled: boolean;
  /**
   * Where the worker got this page's HTML: `network`, `cache_after_timeout`, `cache_after_error`,
   * `cache_after_gateway`, `network_error`, or `unknown` when it could not say (an older worker, or no answer).
   * `no_worker` when no worker served the page.
   */
  readonly htmlFrom: string;
  /** `navigate`, `reload` or `back_forward`. */
  readonly kind: string;
  readonly htmlFirstByte: number | null;
  readonly htmlDone: number | null;
  readonly script: number;
  readonly shown: number | null;
  readonly signedIn: number | null;
  readonly readable: number | null;
  /** The page went to the background before it was readable, so the later stages include that time. */
  readonly hiddenBeforeReadable: boolean;
}

export interface ResumeRecord {
  /** When the page came back to the foreground, epoch milliseconds. */
  readonly at: number;
  readonly hiddenMs: number;
}

export interface BootTimingLog {
  readonly boots: readonly BootRecord[];
  readonly resumes: readonly ResumeRecord[];
}

const EMPTY: BootTimingLog = { boots: [], resumes: [] };

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isNullableNumber = (value: unknown): value is number | null => value === null || isFiniteNumber(value);

function isBootRecord(value: unknown): value is BootRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    isFiniteNumber(record.at) &&
    typeof record.standalone === "boolean" &&
    typeof record.controlled === "boolean" &&
    typeof record.htmlFrom === "string" &&
    typeof record.kind === "string" &&
    isNullableNumber(record.htmlFirstByte) &&
    isNullableNumber(record.htmlDone) &&
    isFiniteNumber(record.script) &&
    isNullableNumber(record.shown) &&
    isNullableNumber(record.signedIn) &&
    isNullableNumber(record.readable) &&
    typeof record.hiddenBeforeReadable === "boolean"
  );
}

function isResumeRecord(value: unknown): value is ResumeRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return isFiniteNumber(record.at) && isFiniteNumber(record.hiddenMs);
}

/** Reads a stored log, dropping anything malformed rather than failing. */
export function parseBootTimingLog(raw: string | null): BootTimingLog {
  if (raw === null) return EMPTY;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (typeof parsed !== "object" || parsed === null) return EMPTY;
  const { boots, resumes } = parsed as { boots?: unknown; resumes?: unknown };
  return {
    boots: Array.isArray(boots) ? boots.filter(isBootRecord).slice(-BOOT_RECORD_LIMIT) : [],
    resumes: Array.isArray(resumes) ? resumes.filter(isResumeRecord).slice(-RESUME_RECORD_LIMIT) : [],
  };
}

export const withBoot = (log: BootTimingLog, boot: BootRecord): BootTimingLog => ({
  boots: [...log.boots, boot].slice(-BOOT_RECORD_LIMIT),
  resumes: log.resumes,
});

export const withResume = (log: BootTimingLog, resume: ResumeRecord): BootTimingLog => ({
  boots: log.boots,
  resumes: [...log.resumes, resume].slice(-RESUME_RECORD_LIMIT),
});

const ms = (value: number | null): string => (value === null ? "-" : `${Math.round(value)}`);

/** One line per load, oldest first, for pasting into a conversation. `formatAt` renders a timestamp. */
export function formatBootTimingLog(log: BootTimingLog, formatAt: (epochMs: number) => string): string {
  const lines = [
    "Pier startup timing (ms from navigation start)",
    "when | mode | html from | kind | html first byte | html done | script | shown | signed in | readable",
  ];
  for (const boot of log.boots) {
    lines.push(
      [
        formatAt(boot.at),
        boot.standalone ? "home screen" : "browser",
        boot.htmlFrom,
        boot.kind,
        ms(boot.htmlFirstByte),
        ms(boot.htmlDone),
        ms(boot.script),
        ms(boot.shown),
        ms(boot.signedIn),
        boot.readable === null ? "never" : ms(boot.readable),
      ].join(" | ") + (boot.hiddenBeforeReadable ? " | went to background first" : ""),
    );
  }
  lines.push("", "Back to the foreground without a page load (seconds hidden)");
  for (const resume of log.resumes) lines.push(`${formatAt(resume.at)} | ${Math.round(resume.hiddenMs / 1000)}`);
  return lines.join("\n");
}

/** What a stage of the page load reports: a time in milliseconds since navigation start. */
export type BootStage = "shown" | "signedIn";

/**
 * True once the page shows a view with content: a page header or the conversation list, no
 * sign-in form, nothing marked busy, and no visible element that only says "Loading…".
 */
/** A loading notice says only this; a message or paragraph that merely starts with "Loading" is content. */
export const isLoadingNotice = (text: string): boolean => /^Loading(?:…|\.{3})?$/.test(text.trim());

export function isViewReadable(doc: Document): boolean {
  if (doc.querySelector("input#token")) return false;
  if (!doc.querySelector('main header, nav[aria-label="Conversations"]')) return false;
  if (doc.querySelector('[aria-busy="true"]')) return false;
  for (const element of doc.querySelectorAll("body *")) {
    if (element.childElementCount === 0 && isLoadingNotice(element.textContent) && element.getClientRects().length > 0) {
      return false;
    }
  }
  return true;
}

export function loadBootTimingLog(storage: Pick<Storage, "getItem"> | undefined = safeStorage()): BootTimingLog {
  try {
    return parseBootTimingLog(storage?.getItem(BOOT_TIMING_STORAGE_KEY) ?? null);
  } catch {
    return EMPTY;
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

const listeners = new Set<() => void>();
let snapshot: BootTimingLog | undefined;

/** The stored log, the same object until a record is added, for `useSyncExternalStore`. */
export function getBootTimingLog(): BootTimingLog {
  snapshot ??= loadBootTimingLog();
  return snapshot;
}

/** Calls `listener` whenever this page adds a record. */
export function subscribeBootTiming(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function save(update: (log: BootTimingLog) => BootTimingLog): void {
  const storage = safeStorage();
  const next = update(storage === undefined ? getBootTimingLog() : loadBootTimingLog(storage));
  try {
    storage?.setItem(BOOT_TIMING_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: timing is best effort.
  }
  snapshot = next;
  for (const listener of listeners) listener();
}

const timing = (value: number | undefined): number | null => (value !== undefined && value > 0 ? Math.round(value) : null);

/** Asks the controlling worker where this page's HTML came from; `unknown` without an answer in time. */
function askHtmlSource(win: Window): Promise<string> {
  const controller = win.navigator.serviceWorker?.controller;
  if (controller == null || typeof MessageChannel === "undefined") return Promise.resolve("unknown");
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = win.setTimeout(() => resolve("unknown"), 2_000);
    channel.port1.addEventListener("message", (event: MessageEvent<unknown>) => {
      win.clearTimeout(timer);
      channel.port1.close();
      const source = (event.data as { source?: unknown } | null)?.source;
      resolve(typeof source === "string" && /^[a-z_]{1,40}$/.test(source) ? source : "unknown");
    });
    channel.port1.start();
    try {
      controller.postMessage({ type: "pier:sw:shell-source" }, [channel.port2]);
    } catch {
      win.clearTimeout(timer);
      resolve("unknown");
    }
  });
}

const stages: Partial<Record<BootStage, number>> = {};

/** Notes when a stage of this page load happened; only the first call per stage counts. */
export function markBootStage(stage: BootStage): void {
  if (typeof performance === "undefined") return;
  stages[stage] ??= performance.now();
}

/**
 * Starts recording this page load. Call once, first thing in the entry script. The record is
 * saved when the view becomes readable or after `READABLE_TIMEOUT_MS`, whichever is first.
 */
export function startBootTiming(win: Window = window): void {
  if (typeof performance === "undefined") return;
  const script = performance.now();
  const at = Math.round(performance.timeOrigin);
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const standalone =
    win.matchMedia?.("(display-mode: standalone)").matches === true ||
    (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const controlled = win.navigator.serviceWorker?.controller != null;
  let hiddenBeforeReadable = win.document.visibilityState !== "visible";
  let finished = false;
  let hiddenAt: number | undefined = win.document.visibilityState === "hidden" ? Date.now() : undefined;

  const finish = async (readable: number | null) => {
    if (finished) return;
    finished = true;
    const htmlFrom = controlled ? await askHtmlSource(win) : "no_worker";
    save((log) =>
      withBoot(log, {
        at,
        standalone,
        controlled,
        htmlFrom,
        kind: navigation?.type ?? "unknown",
        htmlFirstByte: timing(navigation?.responseStart),
        htmlDone: timing(navigation?.responseEnd),
        script: Math.round(script),
        shown: timing(stages.shown),
        signedIn: timing(stages.signedIn),
        readable: readable === null ? null : Math.round(readable),
        hiddenBeforeReadable,
      }),
    );
  };

  const poll = () => {
    if (finished) return;
    if (isViewReadable(win.document)) {
      void finish(performance.now());
      return;
    }
    if (performance.now() - script > READABLE_TIMEOUT_MS) {
      void finish(null);
      return;
    }
    win.setTimeout(poll, 50);
  };
  win.setTimeout(poll, 0);

  win.document.addEventListener("visibilitychange", () => {
    if (win.document.visibilityState === "hidden") {
      if (!finished) hiddenBeforeReadable = true;
      hiddenAt = Date.now();
      return;
    }
    if (hiddenAt === undefined) return;
    const now = Date.now();
    const hiddenMs = now - hiddenAt;
    hiddenAt = undefined;
    save((log) => withResume(log, { at: now, hiddenMs }));
  });
}
