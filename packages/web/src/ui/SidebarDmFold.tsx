import { Icon } from "./bits.tsx";

/** Desktop: the row under the listed direct messages that shows the rest (T-693), or folds them away again. */
export function DmFoldRow({ label, unfolded, onToggle }: {
  readonly label: string;
  readonly unfolded: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      data-dm-fold=""
      aria-expanded={unfolded}
      onClick={onToggle}
      className="flex min-h-8 w-full items-center gap-2.5 rounded-[7px] px-2.25 text-left text-[13px] text-ink-500 transition-colors outline-none hover:bg-ink-200/60 hover:text-ink-800 focus-visible:ring-2 focus-visible:ring-signal-500/50 focus-visible:ring-inset pointer-coarse:min-h-11 dark:text-ink-400 dark:hover:bg-ink-800 dark:hover:text-ink-100"
    >
      <Icon name={unfolded ? "chevronDown" : "more"} className={`size-4 ${unfolded ? "rotate-180" : ""}`} />
      <span className="truncate">{label}</span>
    </button>
  );
}
