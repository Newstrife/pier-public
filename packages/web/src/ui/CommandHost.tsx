import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { recentKeyForPlace, rememberRecentPlace } from "../recentPlaces.ts";
import { streamOf, type Place } from "../routes.ts";
import { toasts } from "./kit.tsx";
import { createLazyComponent, LazySlot } from "./LazySlot.tsx";
import { runPageIntent } from "./pageIntents.ts";
import { useActors, useChannels, useSession } from "./session.ts";

const LazyCommandPalette = createLazyComponent(async () => (await import("./CommandPalette.tsx")).CommandPalette);
const LazyNewTaskDialog = createLazyComponent(async () => (await import("./NewTaskDialog.tsx")).NewTaskDialog);

/** Where a lazily loaded dialog's "Loading…" or "Try again" shows: top centre, over the page, gone while empty. */
const SLOT_FRAME = "fixed top-3 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-white shadow-sm empty:hidden dark:bg-ink-900";

export interface CommandSurfaces {
  readonly paletteOpen: boolean;
  setPaletteOpen(open: boolean): void;
  /** `c` and the palette's New Task: the page's own dialog where it has one (the Board), else one over the page. */
  startNewTask(): void;
  /** The palette and the New Task dialog, loaded the first time they are wanted. */
  readonly view: ReactNode;
}

/**
 * The command palette and the New Task dialog any page can open (T-425), and the record of places opened lately that
 * the palette lists first.
 */
export function useCommandSurfaces(place: Place | undefined, openShortcuts: () => void): CommandSurfaces {
  const { me } = useSession();
  const channels = useChannels().data?.channels;
  const actors = useActors().data?.actors;
  const [paletteOpen, setPaletteOpenState] = useState(false);
  const [paletteWanted, setPaletteWanted] = useState(false);
  const [newTask, setNewTask] = useState<{ readonly serial: number; readonly home: string | null; readonly open: boolean }>();

  const recentKey = recentKeyForPlace(place, {
    channelId: (target) => channels?.find((channel) => channel.target === target)?.id,
    actorId: (handle) => actors?.find((actor) => actor.handle === handle)?.id,
  });
  useEffect(() => {
    if (recentKey !== undefined) rememberRecentPlace(globalThis.localStorage, me.id, recentKey);
  }, [recentKey, me.id]);

  // What had focus when the palette opened (such as the message box), to give it back when it closes with Esc.
  const focusBeforePaletteRef = useRef<Element | null>(null);
  const setPaletteOpen = useCallback((open: boolean) => {
    if (open) {
      focusBeforePaletteRef.current = document.activeElement;
      setPaletteWanted(true);
    }
    setPaletteOpenState(open);
  }, []);

  // A channel on screen (or a thread or Task beside it) is the new Task's Home to start with.
  const homeOnScreen = place?.kind === "conversation" && place.target.startsWith("#") ? streamOf(place.target) : null;
  const startNewTask = useCallback(() => {
    if (runPageIntent("new-task")) return;
    setNewTask((previous) => ({ serial: (previous?.serial ?? 0) + 1, home: homeOnScreen, open: true }));
  }, [homeOnScreen]);

  const view = (
    <>
      {paletteWanted && (
        <div className={SLOT_FRAME}>
          <LazySlot resetKey="command-palette" label="the command palette" compact>
            <LazyCommandPalette
              open={paletteOpen}
              onClose={() => setPaletteOpenState(false)}
              focusBefore={() => focusBeforePaletteRef.current}
              place={place}
              onNewTask={startNewTask}
              onOpenShortcuts={openShortcuts}
            />
          </LazySlot>
        </div>
      )}
      {newTask !== undefined && (
        <div className={SLOT_FRAME}>
          <LazySlot resetKey="new-task" label="the New Task form" compact>
            <LazyNewTaskDialog
              key={newTask.serial}
              open={newTask.open}
              initialHome={newTask.home}
              onClose={() => setNewTask((current) => current && { ...current, open: false })}
              onCreated={(ref, title) => toasts.add({ title: `Added ${ref}`, description: title, timeout: 4000 })}
            />
          </LazySlot>
        </div>
      )}
    </>
  );

  return { paletteOpen, setPaletteOpen, startNewTask, view };
}
