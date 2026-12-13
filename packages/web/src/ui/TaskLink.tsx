import { createContext, useContext, type AnchorHTMLAttributes, type MouseEvent, type ReactNode, type Ref } from "react";

import { PaneContext, widePaneLayout } from "./PaneContext.ts";
import { hashForTarget, isPlainLeftClick, placeFromHash, taskRefFromHref, threadOf } from "../routes.ts";

/**
 * When provided by a channel or the board, unmodified primary clicks on links
 * to standalone Task pages (`#/t/T-42`) open that Task in the right sidebar
 * instead, while modifier and middle clicks still open `#/t/T-42` as a full page.
 */
export const TaskSidebarContext = createContext<((taskRef: string, opener?: HTMLElement | null) => void) | undefined>(
  undefined,
);

export interface ThreadSidebarHandle {
  readonly channel: string;
  openThread(seq: number, opener?: HTMLElement | null): void;
}

/**
 * When provided by a channel, unmodified primary clicks on links to threads of
 * that channel (`#/c/dev%3A121`) open the thread sidebar in place while saving
 * the opener element for `Escape` focus restoration.
 */
export const ThreadSidebarContext = createContext<ThreadSidebarHandle | undefined>(undefined);

function threadFromHref(href: string | undefined): { readonly channel: string; readonly seq: number } | undefined {
  if (href === undefined || href.includes("?")) return undefined;
  const place = placeFromHash(href);
  if (place?.kind !== "conversation") return undefined;
  return threadOf(place.target);
}

/**
 * An internal fragment link that opens a Task or same-channel Thread in the right sidebar when inside a channel or board.
 * Other anchor props (a popup trigger's handlers, `ref`) go on the link; an `onClick` that prevents the default keeps it.
 */
export function PlaceLink({
  href,
  className,
  title,
  "data-pier-ref": dataPierRef,
  "data-pier-mention": dataPierMention,
  "data-origin-task": dataOriginTask,
  children,
  onClick,
  ref,
  ...rest
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "className" | "title" | "children"> & {
  readonly ref?: Ref<HTMLAnchorElement> | undefined;
  readonly href: string;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
  readonly "data-pier-ref"?: string | undefined;
  readonly "data-pier-mention"?: "other" | undefined;
  readonly "data-origin-task"?: string | undefined;
  readonly children?: ReactNode;
}) {
  const panel = useContext(PaneContext);
  const openTask = useContext(TaskSidebarContext);
  const threadSidebar = useContext(ThreadSidebarContext);
  const taskRef = openTask === undefined ? undefined : taskRefFromHref(href);
  const parsedThread = threadSidebar === undefined ? undefined : threadFromHref(href);
  const sameChannelThread =
    parsedThread !== undefined && threadSidebar !== undefined && parsedThread.channel === threadSidebar.channel
      ? parsedThread
      : undefined;

  // Hand-written section URLs and other standalone deep links keep their full-page destination; a `D-n §k`
  // reference opens beside, as `D-n` does (T-556).
  const reference =
    /^#\/(?:d\/D|t\/[TD])-\d+$/i.test(href) || (dataPierRef && (href.startsWith("#/t/") || /^#\/d\/D-\d+\?section=/i.test(href)));
  const handleClick =
    taskRef !== undefined && openTask !== undefined
      ? (event: MouseEvent<HTMLAnchorElement>): void => {
          if (!isPlainLeftClick(event)) return;
          event.preventDefault();
          openTask(taskRef, event.currentTarget);
        }
      : sameChannelThread !== undefined && threadSidebar !== undefined
        ? (event: MouseEvent<HTMLAnchorElement>): void => {
            if (!isPlainLeftClick(event)) return;
            event.preventDefault();
            threadSidebar.openThread(sameChannelThread.seq, event.currentTarget);
          }
        : panel && reference
          ? (event: MouseEvent<HTMLAnchorElement>): void => {
              if (!isPlainLeftClick(event) || !widePaneLayout()) return;
              event.preventDefault();
              panel.show(href, event.currentTarget);
            }
          : undefined;

  return (
    <a
      {...rest}
      ref={ref}
      href={href}
      data-pier-ref={dataPierRef}
      data-pier-mention={dataPierMention}
      data-origin-task={dataOriginTask}
      title={title}
      className={className}
      onClick={
        onClick === undefined
          ? handleClick
          : (event) => {
              onClick(event);
              handleClick?.(event);
            }
      }
    >
      {children}
    </a>
  );
}

/** A link to `taskRef` (`href="#/t/T-42"`) that opens in the right sidebar on plain left-click when available. */
export function TaskLink({
  taskRef,
  className,
  title,
  "data-pier-ref": dataPierRef,
  "data-origin-task": dataOriginTask,
  children,
}: {
  readonly taskRef: string;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
  readonly "data-pier-ref"?: string | undefined;
  readonly "data-origin-task"?: string | undefined;
  readonly children?: ReactNode;
}) {
  const normalized = taskRef.toUpperCase();
  return (
    <PlaceLink
      href={hashForTarget(normalized)}
      className={className}
      title={title}
      data-pier-ref={dataPierRef}
      data-origin-task={dataOriginTask}
    >
      {children ?? normalized}
    </PlaceLink>
  );
}
