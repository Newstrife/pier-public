import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

import { dropIndex, moveKey, stepKey } from "../sidebarOrder.ts";

/** How far a pointer moves before a press becomes a drag, so a click stays a click. */
const DRAG_THRESHOLD_PX = 4;
/** How close to the scrolling list's top or bottom edge the pointer scrolls it while dragging. */
const EDGE_PX = 36;
const EDGE_SPEED_PX = 10;
/** How far outside the list a drop still counts; beyond it the drag is called off. */
const OUTSIDE_PX = 40;

export interface SortableItemProps {
  readonly "data-sort-key": string;
  onPointerDown(event: PointerEvent<HTMLElement>): void;
  onClickCapture(event: MouseEvent<HTMLElement>): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
  onDragStart(event: DragEvent<HTMLElement>): void;
}

export interface SortableListOptions {
  /** The rows' keys, top to bottom, as drawn. */
  readonly keys: readonly string[];
  /** False while the rows are not all known: nothing can be moved. */
  readonly enabled: boolean;
  /**
   * `row`: a mouse drags the whole row (desktop). `handle`: any pointer drags from an element marked
   * `data-sort-handle` inside the row, which should have `touch-action: none` (phones).
   */
  readonly grab: "row" | "handle";
  /** The new order, and the row that moved there. */
  onMove(keys: readonly string[], moved: string): void;
}

export interface SortableList {
  readonly listRef: RefObject<HTMLUListElement | null>;
  /** An empty `<li aria-hidden>` drawn absolutely inside the list, showing where a dragged row will land. */
  readonly indicatorRef: RefObject<HTMLLIElement | null>;
  itemProps(key: string): SortableItemProps;
  /** Moves a row one step, as ⌘⇧↑ / ⌘⇧↓ (Ctrl+Shift elsewhere) do, keeping focus on it. */
  step(key: string, delta: -1 | 1): void;
}

interface Drag {
  readonly key: string;
  readonly item: HTMLElement;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly scroller: HTMLElement | undefined;
  readonly startScroll: number;
  /** The other rows, top to bottom, measured when the press began. */
  readonly others: readonly { readonly middle: number; readonly top: number; readonly bottom: number }[];
  readonly bounds: DOMRect;
  dragging: boolean;
  lastX: number;
  lastY: number;
  landing: number | undefined;
  frame: number | undefined;
  stop(): void;
}

function scrollingAncestor(element: HTMLElement): HTMLElement | undefined {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return undefined;
}

/**
 * Lets the owner drag the rows of one list into a new order, or move one with ⌘⇧↑ / ⌘⇧↓ (Ctrl+Shift+↑ / ↓ elsewhere), without a library:
 * pointer events, with the dragged row and the landing line moved through the DOM so a drag re-renders nothing.
 * Esc, a pointer cancel, or dropping well outside the list calls it off. The click that ends a drag is swallowed,
 * even when the drag was called off before the button came up.
 */
export function useSortableList({ keys, enabled, grab, onMove }: SortableListOptions): SortableList {
  const listRef = useRef<HTMLUListElement>(null);
  const indicatorRef = useRef<HTMLLIElement>(null);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const dragRef = useRef<Drag | undefined>(undefined);
  const swallowClickRef = useRef(false);
  const stopAwaitingReleaseRef = useRef<(() => void) | undefined>(undefined);
  const focusKeyRef = useRef<string | undefined>(undefined);

  // A row moved by keyboard may be the one React moves in the DOM, which drops focus: put it back.
  useLayoutEffect(() => {
    const key = focusKeyRef.current;
    focusKeyRef.current = undefined;
    if (key === undefined) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-sort-key="${CSS.escape(key)}"]`);
    const target = row?.querySelector<HTMLElement>("a[href], [data-sort-handle]") ?? row;
    if (target !== null && target !== undefined && document.activeElement !== target) target.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest" });
  }, [keys]);

  useEffect(
    () => () => {
      dragRef.current?.stop();
      stopAwaitingReleaseRef.current?.();
    },
    [],
  );

  // The click that follows a drag's release, if any, belongs to the drag: the browser sends it in the same task.
  const swallowNextClick = useCallback(() => {
    swallowClickRef.current = true;
    window.setTimeout(() => {
      swallowClickRef.current = false;
    }, 0);
  }, []);

  // A drag called off with the button still down (Esc, a lost focus) still has its release, and that click, to come.
  const awaitRelease = useCallback(
    (pointerId: number) => {
      stopAwaitingReleaseRef.current?.();
      const onRelease = (up: globalThis.PointerEvent): void => {
        if (up.pointerId !== pointerId) return;
        stop();
        swallowNextClick();
      };
      // A new press means the release happened where the page could not see it.
      const stop = (): void => {
        window.removeEventListener("pointerup", onRelease, true);
        window.removeEventListener("pointerdown", stop, true);
        stopAwaitingReleaseRef.current = undefined;
      };
      stopAwaitingReleaseRef.current = stop;
      window.addEventListener("pointerup", onRelease, true);
      window.addEventListener("pointerdown", stop, true);
    },
    [swallowNextClick],
  );

  const step = useCallback((key: string, delta: -1 | 1) => {
    const next = stepKey(keysRef.current, key, delta);
    if (next === undefined) return;
    focusKeyRef.current = key;
    onMoveRef.current(next, key);
  }, []);

  const begin = useCallback(
    (event: PointerEvent<HTMLElement>, key: string) => {
      if (!enabled || dragRef.current !== undefined || keysRef.current.length < 2 || event.button !== 0) return;
      if (!(event.target instanceof Element)) return;
      if (grab === "row") {
        if (event.pointerType !== "mouse" || event.target.closest("button, input, textarea, select") !== null) return;
      } else if (event.target.closest("[data-sort-handle]") === null) {
        return;
      }
      const item = event.currentTarget;
      const list = listRef.current;
      if (list === null) return;
      const rows = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-sort-key]"));
      const others = rows
        .filter((row) => row !== item)
        .map((row) => {
          const rect = row.getBoundingClientRect();
          return { middle: rect.top + rect.height / 2, top: row.offsetTop, bottom: row.offsetTop + row.offsetHeight };
        });
      const scroller = scrollingAncestor(list);

      const scrolled = (): number => (scroller === undefined ? 0 : scroller.scrollTop - drag.startScroll);
      const place = (): void => {
        const y = drag.lastY;
        const dy = y - drag.startY + scrolled();
        item.style.transform = `translateY(${dy}px)`;
        const outside =
          drag.lastX < drag.bounds.left - OUTSIDE_PX ||
          drag.lastX > drag.bounds.right + OUTSIDE_PX ||
          y + scrolled() < drag.bounds.top - OUTSIDE_PX ||
          y + scrolled() > drag.bounds.bottom + OUTSIDE_PX;
        drag.landing = outside ? undefined : dropIndex(drag.others.map((row) => row.middle - scrolled()), y);
        const indicator = indicatorRef.current;
        if (indicator === null) return;
        if (drag.landing === undefined || drag.others.length === 0) {
          indicator.hidden = true;
          return;
        }
        const above = drag.others[drag.landing - 1];
        const below = drag.others[drag.landing];
        const top = above === undefined ? (below?.top ?? 0) - 2 : below === undefined ? above.bottom : (above.bottom + below.top) / 2;
        indicator.style.top = `${top - 1}px`;
        indicator.hidden = false;
      };
      const autoscroll = (): void => {
        drag.frame = undefined;
        if (!drag.dragging || scroller === undefined) return;
        const rect = scroller.getBoundingClientRect();
        const speed =
          drag.lastY < rect.top + EDGE_PX ? -EDGE_SPEED_PX : drag.lastY > rect.bottom - EDGE_PX ? EDGE_SPEED_PX : 0;
        if (speed === 0) return;
        const before = scroller.scrollTop;
        scroller.scrollTop += speed;
        if (scroller.scrollTop !== before) place();
        drag.frame = requestAnimationFrame(autoscroll);
      };
      const finish = (keep: boolean, released: boolean): void => {
        const { dragging, landing } = drag;
        drag.stop();
        if (!dragging) return;
        if (released) swallowNextClick();
        else awaitRelease(drag.pointerId);
        if (!keep || landing === undefined) return;
        const next = moveKey(keysRef.current, key, landing);
        if (next !== keysRef.current) onMoveRef.current(next, key);
      };
      const onPointerMove = (move: globalThis.PointerEvent): void => {
        if (move.pointerId !== drag.pointerId) return;
        drag.lastX = move.clientX;
        drag.lastY = move.clientY;
        if (!drag.dragging) {
          if (Math.hypot(move.clientX - drag.startX, move.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
          drag.dragging = true;
          item.dataset.dragging = "true";
          list.dataset.sorting = "true";
          document.documentElement.style.cursor = "grabbing";
          document.getSelection()?.removeAllRanges();
        }
        move.preventDefault();
        place();
        if (drag.frame === undefined) drag.frame = requestAnimationFrame(autoscroll);
      };
      const onPointerUp = (up: globalThis.PointerEvent): void => {
        if (up.pointerId === drag.pointerId) finish(true, true);
      };
      const onPointerCancel = (cancel: globalThis.PointerEvent): void => {
        if (cancel.pointerId === drag.pointerId) finish(false, true);
      };
      const onKey = (press: globalThis.KeyboardEvent): void => {
        if (press.key !== "Escape") return;
        press.preventDefault();
        press.stopPropagation();
        finish(false, false);
      };
      const onBlur = (): void => finish(false, false);

      const drag: Drag = {
        key,
        item,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        scroller,
        startScroll: scroller?.scrollTop ?? 0,
        others,
        bounds: list.getBoundingClientRect(),
        dragging: false,
        lastX: event.clientX,
        lastY: event.clientY,
        landing: undefined,
        frame: undefined,
        stop: () => {
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerup", onPointerUp);
          window.removeEventListener("pointercancel", onPointerCancel);
          window.removeEventListener("keydown", onKey, true);
          window.removeEventListener("blur", onBlur);
          if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
          item.style.transform = "";
          delete item.dataset.dragging;
          delete list.dataset.sorting;
          document.documentElement.style.cursor = "";
          if (indicatorRef.current !== null) indicatorRef.current.hidden = true;
          dragRef.current = undefined;
        },
      };
      dragRef.current = drag;
      window.addEventListener("pointermove", onPointerMove, { passive: false });
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("blur", onBlur);
    },
    [awaitRelease, enabled, grab, swallowNextClick],
  );

  const itemProps = useCallback(
    (key: string): SortableItemProps => ({
      "data-sort-key": key,
      onPointerDown: (event) => begin(event, key),
      onClickCapture: (event) => {
        if (!swallowClickRef.current) return;
        swallowClickRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyDown: (event) => {
        // Alt+↑ / Alt+↓ belong to switching sidebar rows (T-425), so they never move one.
        if (!enabled || !event.shiftKey || event.altKey || event.metaKey === event.ctrlKey) return;
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        event.stopPropagation();
        step(key, event.key === "ArrowUp" ? -1 : 1);
      },
      // A link or an image would otherwise start the browser's own drag.
      onDragStart: (event) => event.preventDefault(),
    }),
    [begin, enabled, step],
  );

  return { listRef, indicatorRef, itemProps, step };
}
