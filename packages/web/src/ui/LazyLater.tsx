import type { ComponentProps } from "react";

import type { ActivityLaterRow, LaterBack, LaterFold, LaterMenu } from "./Later.tsx";
import { createLazyComponent, LazySlot } from "./LazySlot.tsx";

// Later (T-687) loads after the page: it is not needed to read what waits, and takes no room in the first load.
const LazyLaterMenu = createLazyComponent(async () => (await import("./Later.tsx")).LaterMenu);
const LazyLaterBack = createLazyComponent(async () => (await import("./Later.tsx")).LaterBack);
const LazyLaterFold = createLazyComponent(async () => (await import("./Later.tsx")).LaterFold);
const LazyActivityLaterRow = createLazyComponent(async () => (await import("./Later.tsx")).ActivityLaterRow);

/** The Later menu on an item waiting on the reader; nothing while it loads or if loading fails. */
export function LaterMenuSlot(props: ComponentProps<typeof LaterMenu>) {
  return <LazySlot resetKey="later-menu" quiet><LazyLaterMenu {...props} /></LazySlot>;
}

export function LaterBackSlot(props: ComponentProps<typeof LaterBack>) {
  return <LazySlot resetKey="later-back" quiet><LazyLaterBack {...props} /></LazySlot>;
}

/** The folded Later list; nothing when nothing is put off. */
export function LaterFoldSlot(props: ComponentProps<typeof LaterFold>) {
  if (props.count === 0) return null;
  return <LazySlot resetKey="later-fold" quiet><LazyLaterFold {...props} /></LazySlot>;
}

export function ActivityLaterRowSlot(props: ComponentProps<typeof ActivityLaterRow>) {
  return <LazySlot resetKey="later-row" quiet><LazyActivityLaterRow {...props} /></LazySlot>;
}
