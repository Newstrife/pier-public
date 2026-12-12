export function Segmented<Value extends string>({
  label,
  options,
  labels,
  shortLabels,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly Value[];
  readonly labels: Readonly<Record<Value, string>>;
  readonly shortLabels?: Readonly<Record<Value, string>> | undefined;
  readonly value: Value;
  onChange(next: Value): void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-md bg-ink-200/65 p-0.5 text-xs ring-1 ring-ink-300/50 ring-inset dark:bg-ink-800/80 dark:ring-ink-700/60"
    >
      {options.map((option) => {
        const active = option === value;
        const full = labels[option];
        const compact = shortLabels?.[option];
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            aria-label={compact !== undefined && compact !== full ? full : undefined}
            onClick={() => onChange(option)}
            className={`inline-flex h-5 items-center justify-center rounded-sm px-1.5 sm:px-2.5 font-medium transition-colors ${
              active
                ? "bg-white text-ink-900 shadow-xs ring-1 ring-ink-200/80 dark:bg-ink-700 dark:text-white dark:ring-ink-600/80"
                : "text-ink-600 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100"
            }`}
          >
            {compact !== undefined && compact !== full ? (
              <>
                <span className="sm:hidden">{compact}</span>
                <span className="max-sm:hidden">{full}</span>
              </>
            ) : (
              full
            )}
          </button>
        );
      })}
    </div>
  );
}
