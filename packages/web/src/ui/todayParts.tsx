/** Pieces the Today page's sections share (T-422, T-558). */

export const PANEL = "min-w-0 rounded-xl border border-ink-200 bg-white shadow-xs dark:border-ink-800 dark:bg-ink-950";
export const NOTE = "text-xs text-ink-500 dark:text-ink-400";
export const LIST = "divide-y divide-ink-100 dark:divide-ink-800";
export const ROW_HOVER = "hover:bg-ink-50 dark:hover:bg-ink-900/60";

export function SectionTitle({ id, title, count, note }: { readonly id: string; readonly title: string; readonly count: number; readonly note?: string | undefined }) {
  return (
    <h2 id={id} className="flex scroll-mt-3 flex-wrap items-baseline gap-x-2 px-3 pt-3 pb-2 text-sm font-semibold sm:px-4">
      {title} <span className={`font-normal tabular-nums ${NOTE}`}>{count}</span>
      {note !== undefined && <span className={`ml-auto font-normal ${NOTE}`}>{note}</span>}
    </h2>
  );
}

export const Empty = ({ text }: { readonly text: string }) => (
  <p className={`border-t border-ink-100 px-3 py-2 sm:px-4 dark:border-ink-800 ${NOTE}`}>{text}</p>
);
