import { useEffect, useRef } from "react";

/**
 * Hands a request from the command palette or a global key to the page that does it itself (T-425): the Board opens
 * its own New Task dialog (and marks the card it made), Docs opens its new-Doc card. A page registers while it is on
 * screen. A request made just before navigating to the page waits for it a few seconds, then lapses, so a page that
 * failed to load does not open a form much later.
 */
export type PageIntent = "new-task" | "new-doc";

const PENDING_MS = 10_000;
const handlers = new Map<PageIntent, () => void>();
let pending: { readonly intent: PageIntent; readonly at: number } | undefined;

/** While the calling page is mounted, `intent` runs `handler`, including a request left just before it arrived. */
export function usePageIntent(intent: PageIntent, handler: () => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    const run = (): void => handlerRef.current();
    handlers.set(intent, run);
    if (pending?.intent === intent) {
      const fresh = Date.now() - pending.at <= PENDING_MS;
      pending = undefined;
      if (fresh) run();
    }
    return () => {
      if (handlers.get(intent) === run) handlers.delete(intent);
    };
  }, [intent]);
}

/** Runs `intent` on the page on screen that handles it; false when none does. */
export function runPageIntent(intent: PageIntent): boolean {
  const handler = handlers.get(intent);
  handler?.();
  return handler !== undefined;
}

/** Leaves `intent` for the page about to open, which runs it as it mounts. */
export function leavePageIntent(intent: PageIntent): void {
  pending = { intent, at: Date.now() };
}
