import { describe, expect, it } from "vitest";

import { networkShellHref, recoverFromPreloadError, reloadFromNetwork, stripNetworkShellParam } from "./serviceWorker.ts";

describe("Vite lazy-chunk preload recovery", () => {
  it("reloads at most once per URL when online and never reloads offline", () => {
    let guard: string | null = null;
    let reloads = 0;

    expect(
      recoverFromPreloadError({
        online: false,
        href: "https://pier.example/#/d/D-10",
        getGuard: () => guard,
        setGuard: (value) => {
          guard = value;
        },
        reload: () => {
          reloads += 1;
        },
      }),
    ).toBe(false);
    expect(reloads).toBe(0);

    expect(
      recoverFromPreloadError({
        online: true,
        handledInline: true,
        href: "https://pier.example/#/d/D-10",
        getGuard: () => guard,
        setGuard: (value) => {
          guard = value;
        },
        reload: () => {
          reloads += 1;
        },
      }),
    ).toBe(false);
    expect(reloads).toBe(0);
    expect(guard).toBeNull();

    expect(
      recoverFromPreloadError({
        online: true,
        href: "https://pier.example/#/d/D-10",
        getGuard: () => guard,
        setGuard: (value) => {
          guard = value;
        },
        reload: () => {
          reloads += 1;
        },
      }),
    ).toBe(true);
    expect(reloads).toBe(1);

    // A second failure on the same URL must not loop.
    expect(
      recoverFromPreloadError({
        online: true,
        href: "https://pier.example/#/d/D-10",
        getGuard: () => guard,
        setGuard: (value) => {
          guard = value;
        },
        reload: () => {
          reloads += 1;
        },
      }),
    ).toBe(false);
    expect(reloads).toBe(1);
  });
});

describe("reloading from the network (T-579)", () => {
  it("marks the address so the worker skips its cached shell, and removes only the marker afterwards", () => {
    expect(networkShellHref("https://pier.test/#/c/dev")).toBe("https://pier.test/?pier-shell=network#/c/dev");
    expect(networkShellHref("https://pier.test/debug?agent=max")).toBe("https://pier.test/debug?agent=max&pier-shell=network");

    const replaced: string[] = [];
    const fakeWindow = (href: string) =>
      ({
        location: { href },
        history: { state: { k: 1 }, replaceState: (_state: unknown, _title: string, url: string) => replaced.push(url) },
      }) as unknown as Window;
    stripNetworkShellParam(fakeWindow("https://pier.test/?pier-shell=network#/t/T-1"));
    stripNetworkShellParam(fakeWindow("https://pier.test/debug?agent=max&pier-shell=network"));
    stripNetworkShellParam(fakeWindow("https://pier.test/#/c/dev"));
    expect(replaced).toEqual(["/#/t/T-1", "/debug?agent=max"]);
  });

  it("reloads the same history entry, keeping its state, with the marker on its address", () => {
    const steps: unknown[] = [];
    const win = {
      location: { href: "https://pier.test/#/d/D-1", reload: () => steps.push("reload") },
      history: {
        state: { pierBack: "#/activity" },
        replaceState: (state: unknown, _title: string, url: string) => steps.push([state, url]),
      },
    } as unknown as Window;
    reloadFromNetwork(win);
    expect(steps).toEqual([[{ pierBack: "#/activity" }, "https://pier.test/?pier-shell=network#/d/D-1"], "reload"]);
  });
});
