import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Api } from "../api/client.ts";
import { docQueryStaleAfter } from "./docQueries.ts";
import type { ChangeEvent } from "./eventSocket.ts";
import { createLiveSyncController, LIVE_SYNC_BATCH_MS } from "./useLiveSync.ts";

const watching: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const stop of watching.splice(0)) stop();
  vi.useRealTimers();
});

/** Nine Docs waiting in a Task's request to publish them, as its page asks for each (T-339:263). */
const WAITING = Array.from({ length: 9 }, (_, index) => `D-${index + 1}`);
const publication = (ref: string): QueryKey => ["docs", "publication", ref];

/** The page with that request open, the Docs list, and D-1 open beside it: what each event makes it fetch. */
async function reviewPage() {
  const fetched: string[] = [];
  const queries = new QueryClient();
  const keys: QueryKey[] = [...WAITING.map(publication), ["docs", "list"], ["docs", "one", "D-1"], ["docs", "comments", "D-1", "seen"]];
  for (const queryKey of keys) {
    const observer = new QueryObserver(queries, {
      queryKey,
      queryFn: () => {
        fetched.push(queryKey.join("/"));
        return Promise.resolve({});
      },
      staleTime: 5_000,
      retry: false,
    });
    watching.push(observer.subscribe(() => undefined));
  }
  await vi.advanceTimersByTimeAsync(0);
  fetched.length = 0;
  const sync = createLiveSyncController({
    api: {} as Api,
    queries,
    onUnauthenticated: () => {
      throw new Error("unexpected sign-out");
    },
  });
  /** Applies the events as one batch and returns what it fetched. */
  const batch = async (...events: ChangeEvent[]): Promise<string[]> => {
    fetched.length = 0;
    for (const event of events) sync.apply(event);
    await vi.advanceTimersByTimeAsync(LIVE_SYNC_BATCH_MS + 1);
    await vi.advanceTimersByTimeAsync(0);
    return fetched.toSorted();
  };
  return { sync, batch };
}

const docUpdated = (doc_ref?: string): ChangeEvent => (doc_ref === undefined ? { type: "doc:updated" } : { type: "doc:updated", doc_ref });
const publications = (fetched: readonly string[]) => fetched.filter((key) => key.startsWith("docs/publication/"));

describe("a Doc's change on a page reviewing Docs to publish", () => {
  it("asks again for no waiting Doc's publication when other Docs change, in two batches", async () => {
    const { sync, batch } = await reviewPage();

    const first = await batch(docUpdated("D-20"), docUpdated("D-21"));
    const second = await batch(docUpdated("D-22"));

    // Before T-700: nine in each batch, eighteen in all.
    expect(publications([...first, ...second])).toEqual([]);
    expect(first).toEqual(["docs/list"]);
    expect(second).toEqual(["docs/list"]);
    sync.dispose();
  });

  it("asks again for the publication of the waiting Doc that changed, and only it", async () => {
    const { sync, batch } = await reviewPage();

    expect(await batch(docUpdated("D-3"))).toEqual(["docs/list", "docs/publication/D-3"]);
    // D-1 is open too: its text and comments are asked again with it.
    expect(await batch(docUpdated("D-1"))).toEqual(["docs/comments/D-1/seen", "docs/list", "docs/one/D-1", "docs/publication/D-1"]);
    sync.dispose();
  });

  it("keeps each Doc a batch names, which would otherwise take one another's place", async () => {
    const { sync, batch } = await reviewPage();

    expect(publications(await batch(docUpdated("D-3"), docUpdated("D-20"), docUpdated("D-5")))).toEqual([
      "docs/publication/D-3",
      "docs/publication/D-5",
    ]);
    sync.dispose();
  });

  it("asks again for every Doc when the event names none", async () => {
    const { sync, batch } = await reviewPage();

    const fetched = await batch(docUpdated());

    expect(publications(fetched)).toHaveLength(9);
    expect(fetched).toContain("docs/one/D-1");
    sync.dispose();
  });
});

describe("which Doc queries a Doc's change makes stale", () => {
  it.each([
    [["docs", "list"], true],
    [["docs", "list", "folder", "pier", undefined, "open"], true],
    [["docs", "one", "D-12"], true],
    [["docs", "one", "d-12"], true],
    [["docs", "one", "D-120"], false],
    [["docs", "comments", "D-12", "peek"], true],
    [["docs", "comments", "D-7", "peek"], false],
    [["docs", "publication", "D-12"], true],
    [["docs", "publication", "D-7"], false],
    [["docs", "something-new", "D-7"], true],
    [["tasks", "one", "D-12"], false],
  ])("%j: %s for D-12", (queryKey, stale) => {
    expect(docQueryStaleAfter({ queryKey }, "D-12")).toBe(stale);
  });
});
