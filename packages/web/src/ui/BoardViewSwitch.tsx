import { BOARD_HASH, TODAY_HASH } from "../routes.ts";

const VIEWS = [
  { id: "board", label: "Board", href: BOARD_HASH },
  { id: "today", label: "Today", href: TODAY_HASH },
] as const;

const SEGMENT = "inline-flex h-5 items-center justify-center rounded-sm px-1.5 font-medium sm:px-2.5";

/**
 * The title of the Board and of Today (T-422), drawn as a two-way switch: the page's own name is its heading, the
 * other is a link to it. The Tasks as they are now, or what a day did to them.
 */
export function BoardViewSwitch({ current }: { readonly current: (typeof VIEWS)[number]["id"] }) {
  return (
    <nav
      aria-label="Board or Today"
      className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-ink-200/65 p-0.5 text-xs ring-1 ring-ink-300/50 ring-inset dark:bg-ink-800/80 dark:ring-ink-700/60"
    >
      {VIEWS.map((view) =>
        view.id === current ? (
          <h1
            key={view.id}
            className={`${SEGMENT} bg-white text-ink-900 shadow-xs ring-1 ring-ink-200/80 dark:bg-ink-700 dark:text-white dark:ring-ink-600/80`}
          >
            {view.label}
          </h1>
        ) : (
          <a
            key={view.id}
            href={view.href}
            className={`${SEGMENT} text-ink-600 transition-colors hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100`}
          >
            {view.label}
          </a>
        ),
      )}
    </nav>
  );
}
