/**
 * Which request's "All context" view is open (T-691), kept outside the card that opened it: a card in a message
 * list can scroll out and unmount while the view stays open over the page. One view at a time; the host, mounted
 * once in the workspace, loads the view only when it opens.
 */

import { useEffect, useSyncExternalStore } from "react";

import { Icon, QUIET_BUTTON } from "./bits.tsx";
import { LazyDecisionContextSlot } from "./LazyPanels.tsx";

let openRef: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null): void {
  if (next === openRef) return;
  openRef = next;
  for (const listener of listeners) listener();
}

/** Opens the view for the request `taskRef` waits on now. */
export function openDecisionContext(taskRef: string): void {
  set(taskRef.toUpperCase());
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function DecisionContextHost() {
  const taskRef = useSyncExternalStore(subscribe, () => openRef);
  const open = taskRef !== null;
  // Following any link of the view goes somewhere else of the page (or its side pane): close it, so the reader
  // sees what they opened. A link out to GitHub or a new tab changes no route and leaves it open.
  useEffect(() => {
    if (!open) return;
    const close = (): void => set(null);
    window.addEventListener("popstate", close);
    window.addEventListener("hashchange", close);
    return () => {
      window.removeEventListener("popstate", close);
      window.removeEventListener("hashchange", close);
    };
  }, [open]);
  if (taskRef === null) return null;
  return <LazyDecisionContextSlot taskRef={taskRef} onClose={() => set(null)} />;
}

/** The button on a request's card that opens the view. */
export function AllContextButton({ taskRef, className = "" }: { readonly taskRef: string; readonly className?: string }) {
  return (
    <button
      type="button"
      data-all-context={taskRef}
      className={`${QUIET_BUTTON} gap-1 px-2 py-1 text-xs ${className}`}
      onClick={() => openDecisionContext(taskRef)}
    >
      <Icon name="expand" className="size-3.5" />
      All context
    </button>
  );
}
