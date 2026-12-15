import { afterEach, describe, expect, it, vi } from "vitest";

import { getTheme, readTheme, setTheme, subscribeTheme } from "./theme.ts";

function denied(): never {
  throw new Error("Storage unavailable");
}

describe("the device theme", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([null, "", "letterpress", "unknown", "pixel-pier"])("accepts only a saved Pixel Pier choice (%s)", (value) => {
    vi.stubGlobal("localStorage", { getItem: () => value });
    expect(readTheme()).toBe(value === "pixel-pier" ? "pixel-pier" : "letterpress");
  });

  it("keeps the current page usable when the browser refuses storage", () => {
    vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    expect(readTheme()).toBe("letterpress");
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);
    setTheme("pixel-pier");
    expect(getTheme()).toBe("pixel-pier");
    expect(document.documentElement.dataset.theme).toBe("pixel-pier");
    unsubscribe();
    setTheme("letterpress");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
