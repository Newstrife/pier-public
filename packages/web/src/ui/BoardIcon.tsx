/** Board marks use the shared line weight. They belong to the lazy Board chunk. */
const paths = {
  requests: "M4 4h16v12H9l-5 4zM12 7v3M12 13h.01",
  running: "M12 3a9 9 0 1 0 9 9M12 3v9h9",
  waiting: "M10 9v6M14 9v6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  unattended: "M12 8v5M12 16h.01M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  in_progress: "M12 3a9 9 0 1 0 9 9M12 3v9l6-6",
  backlog: "M4 6h16M4 11h16M4 16h16",
  todo: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  closed: "M8 12l3 3 5-6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  fold: "M5 12h14",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8M4 20a8 6 0 0 1 16 0",
  pr: "M7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M7 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0M5 8v8M21 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 6h4q3 0 3 3v7M15 3l-3 3 3 3",
};

export function BoardIcon({ name, className = "size-3.5" }: { readonly name: keyof typeof paths; readonly className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>
      <path d={paths[name]} />
    </svg>
  );
}
