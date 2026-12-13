/**
 * Client-side Service Worker registration and Vite lazy-chunk recovery.
 *
 * Registers `/sw.js` at scope `/` with `updateViaCache: "none"` so iOS Safari
 * and desktop browsers check the server directly on every update check, triggers
 * update checks when a backgrounded PWA returns to the foreground, and prevents
 * infinite reload loops if a lazy chunk cannot be fetched after a deploy.
 */

import { NETWORK_SHELL_PARAM, NETWORK_SHELL_VALUE } from "../sw/shellCache.ts";
import { hasActiveRetryableLoad } from "./lazyChunk.ts";

const PRELOAD_RELOAD_GUARD_KEY = "pier.preloadReloadKey";

export interface PreloadRecoveryEnvironment {
  readonly online: boolean;
  /** True when a `LazySlot`-guarded retryable import is handling the failure inline. */
  readonly handledInline?: boolean | undefined;
  readonly href: string;
  getGuard(): string | null;
  setGuard(value: string): void;
  reload(): void;
}

/**
 * Recovers at most once per URL when an unguarded lazy dynamic import fails after a
 * deployment, doing nothing when offline, when an inline `LazySlot` boundary is handling
 * the failure, or when a reload for the same URL already happened.
 */
export function recoverFromPreloadError(env: PreloadRecoveryEnvironment): boolean {
  if (!env.online) return false;
  if (env.handledInline === true) return false;
  if (env.getGuard() === env.href) return false;
  env.setGuard(env.href);
  env.reload();
  return true;
}

/** `href` with the marker that makes the service worker load the page from the network instead of its cached shell. */
export function networkShellHref(href: string): string {
  const url = new URL(href);
  url.searchParams.set(NETWORK_SHELL_PARAM, NETWORK_SHELL_VALUE);
  return url.href;
}

/**
 * Reloads the page from the network (T-579): a plain reload would get the worker's cached shell again, which
 * after a deploy is still the previous build until the new worker has installed. The marker goes onto the
 * current history entry first and the entry is then reloaded, so its state (where Back returns to) survives.
 */
export function reloadFromNetwork(win: Window = window): void {
  win.history.replaceState(win.history.state, "", networkShellHref(win.location.href));
  win.location.reload();
}

/** Removes the network-reload marker from the address once the page has loaded, keeping the rest of it. */
export function stripNetworkShellParam(win: Window = window): void {
  const url = new URL(win.location.href);
  if (!url.searchParams.has(NETWORK_SHELL_PARAM)) return;
  url.searchParams.delete(NETWORK_SHELL_PARAM);
  win.history.replaceState(win.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

export function installPreloadErrorRecovery(win: Window = window): () => void {
  const onPreloadError = (event: Event): void => {
    const recovered = recoverFromPreloadError({
      online: win.navigator.onLine !== false,
      handledInline: hasActiveRetryableLoad(),
      href: win.location.href,
      getGuard: () => {
        try {
          return win.sessionStorage.getItem(PRELOAD_RELOAD_GUARD_KEY);
        } catch {
          return win.location.href;
        }
      },
      setGuard: (value) => {
        try {
          win.sessionStorage.setItem(PRELOAD_RELOAD_GUARD_KEY, value);
        } catch {
          // Storage blocked: skip reloading rather than risk a loop.
        }
      },
      reload: () => reloadFromNetwork(win),
    });
    if (recovered) event.preventDefault();
  };
  win.addEventListener("vite:preloadError", onPreloadError);
  return () => win.removeEventListener("vite:preloadError", onPreloadError);
}

/**
 * Registers the root Service Worker in production builds and refreshes it when
 * the app returns to the foreground or regains connectivity.
 */
export function registerServiceWorker(win: Window = window, doc: Document = document): () => void {
  if (!("serviceWorker" in win.navigator)) return () => undefined;

  let registration: ServiceWorkerRegistration | undefined;
  let stopped = false;

  const checkForUpdate = (): void => {
    if (stopped || doc.visibilityState !== "visible") return;
    void registration?.update().catch(() => undefined);
  };

  void win.navigator.serviceWorker
    .register("/sw.js", { scope: "/", updateViaCache: "none" })
    .then((registered) => {
      if (stopped) return;
      registration = registered;
    })
    .catch(() => undefined);

  doc.addEventListener("visibilitychange", checkForUpdate);
  win.addEventListener("online", checkForUpdate);

  return () => {
    stopped = true;
    doc.removeEventListener("visibilitychange", checkForUpdate);
    win.removeEventListener("online", checkForUpdate);
  };
}
