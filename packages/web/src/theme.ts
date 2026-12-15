/** The browser owns the visual theme. Both themes follow the system color scheme. */
export const THEMES = { letterpress: "Letterpress", "pixel-pier": "Pixel Pier" } as const;
export type Theme = keyof typeof THEMES;
const KEY = "pier.theme";
const listeners = new Set<() => void>();
let theme: Theme = "letterpress";

export const getTheme = (): Theme => theme;

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === "pixel-pier" ? "pixel-pier" : "letterpress";
  } catch {
    return "letterpress";
  }
}

function applyTheme(next: Theme): void {
  theme = next;
  document.documentElement.dataset.theme = next;
  for (const listener of listeners) listener();
}

export function setTheme(next: Theme): void {
  applyTheme(next);
  try {
    if (next === "letterpress") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // The choice still works for this page when storage is unavailable.
  }
}

/** Apply the stored theme before React paints, including when the first screen is offline. */
export function installTheme(): void {
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const original = meta.content;
    subscribeTheme(() => {
      meta.content = theme === "pixel-pier" ? meta.dataset.pixelPier ?? original : original;
    });
  }
  applyTheme(readTheme());
  window.addEventListener("storage", (event) => {
    if (event.key === KEY || event.key === null) applyTheme(readTheme());
  });
}
