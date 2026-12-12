import { BOARD_HASH, TODAY_HASH } from "../routes.ts";
import { SEGMENT_GROUP, segmentClass } from "./bits.tsx";

const VIEWS = [
  { id: "board", label: "Board", href: BOARD_HASH },
  { id: "today", label: "Today", href: TODAY_HASH },
] as const;

/**
 * The title of the Board and of Today (T-422), drawn as a two-way switch: the page's own name is its heading, the
 * other is a link to it. The Tasks as they are now, or what a day did to them.
 */
export function BoardViewSwitch({ current }: { readonly current: (typeof VIEWS)[number]["id"] }) {
  return (
    <nav
      aria-label="Board or Today"
      className={`${SEGMENT_GROUP} shrink-0 max-[360px]:*:px-1`}
    >
      {VIEWS.map((view) =>
        view.id === current ? (
          <h1
            key={view.id}
            className={segmentClass(true)}
          >
            {view.label}
          </h1>
        ) : (
          <a
            key={view.id}
            href={view.href}
            className={segmentClass(false)}
          >
            {view.label}
          </a>
        ),
      )}
    </nav>
  );
}
