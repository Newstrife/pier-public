import type { ReactNode } from "react";

import type { CollapsedSectionSummary, SidebarSectionId } from "../sidebar.ts";
import { SIDEBAR_SECTION_TITLES } from "../sidebarOrder.ts";
import { Icon, UnreadBadge, Working } from "./bits.tsx";

export const SECTION_HEADING = "flex min-h-7.5 items-center gap-1.5 px-1 text-[13px] font-semibold text-ink-500 dark:text-ink-400";

export function SectionCount({ count }: { readonly count: number }) {
  return <span className="text-xs font-normal tabular-nums">{count}</span>;
}

/** On phones the count covers only the rows in this section. Active has its own count. */
export function SidebarSection({
  id,
  count,
  collapsed,
  summary,
  onToggle,
  children,
}: {
  readonly id: SidebarSectionId;
  readonly count?: number;
  readonly collapsed: boolean;
  readonly summary?: CollapsedSectionSummary;
  onToggle(section: SidebarSectionId): void;
  readonly children: ReactNode;
}) {
  const panelId = `sidebar-section-${id}`;
  return (
    <section className="border-ink-200 max-md:not-first:border-t max-md:not-first:pt-0.5 md:pt-2 dark:border-ink-800">
      <h2>
        <button
          type="button"
          data-sidebar-section={id}
          aria-expanded={!collapsed}
          aria-controls={panelId}
          onClick={() => onToggle(id)}
          className={`${SECTION_HEADING} w-full rounded-md text-left transition-colors outline-none select-none hover:bg-ink-200/60 focus-visible:ring-2 focus-visible:ring-signal-500/50 md:px-2.5 md:text-[11px] md:tracking-[0.09em] md:uppercase md:pointer-coarse:min-h-11 dark:hover:bg-ink-800/60`}
        >
          <span className="min-w-0 truncate">{SIDEBAR_SECTION_TITLES[id]}</span>
          {count !== undefined && count > 0 && <SectionCount count={count} />}
          {collapsed && summary?.working !== undefined && <Working label={summary.working} />}
          {collapsed && <UnreadBadge unread={summary?.unread} />}
          <Icon
            name="chevronDown"
            className={`ml-auto size-4 transition-transform duration-150 ${collapsed ? "-rotate-90" : ""}`}
          />
        </button>
      </h2>
      <div id={panelId} hidden={collapsed} className="md:mt-1">
        {!collapsed && children}
      </div>
    </section>
  );
}
