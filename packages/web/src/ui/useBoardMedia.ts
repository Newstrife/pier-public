import { useCallback, useMemo, useSyncExternalStore } from "react";

/** Keep keyboard navigation and menu items in step with the visible Board when a screen rotates or resizes. */
export function useBoardMedia(query: string): boolean {
  const media = useMemo(() => typeof matchMedia === "undefined" ? undefined : matchMedia(query), [query]);
  const subscribe = useCallback((notify: () => void) => {
    media?.addEventListener("change", notify);
    return () => media?.removeEventListener("change", notify);
  }, [media]);
  return useSyncExternalStore(subscribe, () => media?.matches ?? false, () => false);
}
