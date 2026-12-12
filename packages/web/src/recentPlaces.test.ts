import { describe, expect, it } from "vitest";

import { placeFromHash } from "./routes.ts";
import {
  readRecentPlaces,
  RECENT_PLACES_LIMIT,
  recentKeyForPlace,
  recentPlacesStorageKey,
  rememberRecentPlace,
} from "./recentPlaces.ts";

const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const DEV = "11111111-1111-4111-8111-111111111111";
const KEEL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

const lookup = {
  channelId: (target: string) => (target === "#dev" ? DEV : undefined),
  actorId: (handle: string) => (handle === "keel" ? KEEL : undefined),
};
const keyFor = (hash: string): string | undefined => recentKeyForPlace(placeFromHash(hash), lookup);

describe("recent places", () => {
  it("keeps references only, newest first, once each, per actor", () => {
    const storage = memoryStorage();
    rememberRecentPlace(storage, ME, `channel:${DEV}`);
    rememberRecentPlace(storage, ME, "task:T-425");
    rememberRecentPlace(storage, ME, `channel:${DEV}`);
    rememberRecentPlace(storage, OTHER, "doc:D-2");
    expect(readRecentPlaces(storage, ME)).toEqual([`channel:${DEV}`, "task:T-425"]);
    expect(readRecentPlaces(storage, OTHER)).toEqual(["doc:D-2"]);
    expect(storage.data.get(recentPlacesStorageKey(ME))).toBe(JSON.stringify([`channel:${DEV}`, "task:T-425"]));
  });

  it("keeps the newest few and ignores what is not a key", () => {
    const storage = memoryStorage();
    for (let n = 1; n <= RECENT_PLACES_LIMIT + 5; n += 1) rememberRecentPlace(storage, ME, `task:T-${n}`);
    const kept = readRecentPlaces(storage, ME);
    expect(kept).toHaveLength(RECENT_PLACES_LIMIT);
    expect(kept[0]).toBe(`task:T-${RECENT_PLACES_LIMIT + 5}`);
    rememberRecentPlace(storage, ME, "title:Deploy the release");
    expect(readRecentPlaces(storage, ME)[0]).toBe(`task:T-${RECENT_PLACES_LIMIT + 5}`);
  });

  it("reads broken or foreign data as nothing kept, and survives a storage that refuses", () => {
    const storage = memoryStorage();
    storage.data.set(recentPlacesStorageKey(ME), "{not json");
    expect(readRecentPlaces(storage, ME)).toEqual([]);
    storage.data.set(recentPlacesStorageKey(ME), JSON.stringify({ a: 1 }));
    expect(readRecentPlaces(storage, ME)).toEqual([]);
    storage.data.set(recentPlacesStorageKey(ME), JSON.stringify(["task:T-1", 7, "doc:D-3", "channel:#dev"]));
    expect(readRecentPlaces(storage, ME)).toEqual(["task:T-1", "doc:D-3"]);
    const refusing = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(() => rememberRecentPlace(refusing, ME, "task:T-1")).not.toThrow();
    expect(readRecentPlaces(undefined, ME)).toEqual([]);
  });

  it("keeps channels and people by id, Tasks and Docs by ref, and nothing for threads or other pages", () => {
    expect(keyFor("#/c/dev")).toBe(`channel:${DEV}`);
    expect(keyFor("#/dm/keel")).toBe(`dm:${KEEL}`);
    expect(keyFor("#/t/T-425")).toBe("task:T-425");
    expect(keyFor("#/c/dev?task=T-12")).toBe("task:T-12");
    expect(keyFor("#/board?task=T-7")).toBe("task:T-7");
    expect(keyFor("#/d/D-2")).toBe("doc:D-2");
    expect(keyFor("#/c/dev:12")).toBeUndefined();
    expect(keyFor("#/dm/keel:3")).toBeUndefined();
    expect(keyFor("#/c/unknown")).toBeUndefined();
    expect(keyFor("#/dm/nobody")).toBeUndefined();
    expect(keyFor("#/board")).toBeUndefined();
    expect(keyFor("#/search?q=x")).toBeUndefined();
    expect(recentKeyForPlace(undefined, lookup)).toBeUndefined();
  });
});
