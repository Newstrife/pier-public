import { Menu } from "@base-ui/react/menu";
import { useRef, useState } from "react";

import { SIDEBAR_SECTIONS, type SidebarSection } from "@pier/shared/protocol";

import { SIDEBAR_SECTION_TITLES } from "../sidebarOrder.ts";
import { Icon } from "./bits.tsx";
import { MENU_ITEM, POP, SURFACE } from "./kit.tsx";
import { SORTABLE_ROW, SortableRows, type SidebarSections, type SortRow } from "./SidebarOrder.tsx";
import type { SortableItemProps } from "./useSortableList.ts";

const KIND_ICON = { channel: "hash", private: "lock", doc: "docs", dm: "at" } as const;

interface OpenMenu {
  readonly anchor: HTMLElement;
  readonly label: string;
  readonly up: (() => void) | undefined;
  readonly down: (() => void) | undefined;
}

/**
 * The phone sidebar while the owner puts it in order (Reorder, then Done): Pinned, Channels and Direct messages
 * each in full, as they are kept, not as browsing groups them. A row moves by dragging its handle, or by tapping the
 * handle for Move up / Move down; nothing opens from here.
 */
export function MobileSidebarReorder({ sections }: { readonly sections: SidebarSections }) {
  const [menu, setMenu] = useState<OpenMenu | undefined>(undefined);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  return (
    <div data-mobile-reorder="" className="space-y-3">
      <p className="px-2 text-xs text-ink-500 dark:text-ink-400">
        Drag a row by its handle, or tap the handle to move it up or down.
      </p>
      {SIDEBAR_SECTIONS.map((section) =>
        sections.rows[section].length === 0 ? null : (
          <section key={section} aria-labelledby={`reorder-${section}`}>
            <h2
              id={`reorder-${section}`}
              className="flex h-7 items-center px-2 font-mono text-[10.5px] font-medium tracking-[0.08em] text-ink-500 uppercase dark:text-ink-400"
            >
              {SIDEBAR_SECTION_TITLES[section]}
            </h2>
            <SortableRows
              section={section}
              rows={sections.rows[section]}
              enabled={sections.ready[section]}
              grab="handle"
              reorder={sections.reorder}
              className="space-y-0.5 rounded-lg bg-white/85 p-1 ring-1 ring-ink-200/85 dark:bg-ink-900/75 dark:ring-ink-800"
            >
              {(sortable) =>
                sections.rows[section].map((row, index, all) => (
                  <ReorderRow
                    key={row.key}
                    row={row}
                    section={section}
                    sortableProps={sortable.itemProps(row.key)}
                    enabled={sections.ready[section]}
                    onOpenMenu={(anchor) => {
                      returnFocusRef.current = anchor;
                      setMenu({
                        anchor,
                        label: row.label,
                        up: index === 0 ? undefined : () => sortable.step(row.key, -1),
                        down: index === all.length - 1 ? undefined : () => sortable.step(row.key, 1),
                      });
                    }}
                  />
                ))
              }
            </SortableRows>
          </section>
        ),
      )}
      <Menu.Root open={menu !== undefined} onOpenChange={(open) => !open && setMenu(undefined)}>
        <Menu.Portal>
          <Menu.Positioner anchor={menu?.anchor} side="bottom" align="end" sideOffset={4} className="z-50 outline-none">
            <Menu.Popup finalFocus={returnFocusRef} aria-label={menu === undefined ? undefined : `Move ${menu.label}`} className={`${SURFACE} ${POP} min-w-40 p-1`}>
              <Menu.Item disabled={menu?.up === undefined} onClick={() => menu?.up?.()} className={MENU_ITEM}>
                Move up
              </Menu.Item>
              <Menu.Item disabled={menu?.down === undefined} onClick={() => menu?.down?.()} className={MENU_ITEM}>
                Move down
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

function ReorderRow({
  row,
  section,
  sortableProps,
  enabled,
  onOpenMenu,
}: {
  readonly row: SortRow;
  readonly section: SidebarSection;
  readonly sortableProps: SortableItemProps;
  readonly enabled: boolean;
  onOpenMenu(anchor: HTMLElement): void;
}) {
  return (
    <li {...sortableProps} data-reorder-section={section} className={`flex min-h-11 items-center gap-2.5 rounded-lg pl-2.5 ${SORTABLE_ROW}`}>
      <Icon name={KIND_ICON[row.kind]} className="size-4 text-ink-500 dark:text-ink-400" />
      <span className="min-w-0 flex-1 truncate text-sm text-ink-800 dark:text-ink-100">{row.name}</span>
      <button
        type="button"
        data-sort-handle=""
        disabled={!enabled}
        aria-label={`Move ${row.label}`}
        aria-haspopup="menu"
        onClick={(event) => onOpenMenu(event.currentTarget)}
        className="inline-flex size-11 shrink-0 touch-none items-center justify-center rounded-lg text-ink-400 [-webkit-touch-callout:none] hover:bg-ink-100 hover:text-ink-700 focus-visible:ring-2 focus-visible:ring-signal-500/50 focus-visible:outline-none disabled:opacity-40 dark:text-ink-500 dark:hover:bg-ink-800 dark:hover:text-ink-200"
      >
        <Icon name="grip" className="size-4.5" />
      </button>
    </li>
  );
}
