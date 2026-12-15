import type { Dialog } from "@base-ui/react/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { CAT_PORTRAITS, HUMAN_PORTRAITS, type MeResponse } from "@pier/shared/protocol";

import { PORTRAIT_NAMES } from "../pixel/portraitNames.ts";
import { isCatPortrait } from "../pixel/portraits.ts";
import { queryRefresherOf, refreshActorQueries } from "../sync/queryRefresh.ts";
import { saveSessionActor } from "../session.ts";
import { ALERT, Avatar, Icon, OUTLINE_BUTTON, PRIMARY_BUTTON, QUIET_BUTTON } from "./bits.tsx";
import { ModalDialog } from "./kit.tsx";
import { messageOf, useSession } from "./session.ts";

export function AvatarPickerDialog({
  open,
  onClose,
  finalFocus,
  agent,
}: {
  readonly open: boolean;
  onClose(): void;
  readonly finalFocus?: Dialog.Popup.Props["finalFocus"];
  readonly agent?: { readonly handle: string; readonly saved: string | null };
}) {
  const { api, me, canSend, offline } = useSession();
  const queries = useQueryClient();
  const handle = agent?.handle ?? me.handle;
  const saved = agent === undefined ? me.avatar_seed ?? null : agent.saved;
  const options = agent === undefined ? HUMAN_PORTRAITS : CAT_PORTRAITS;
  const [choice, setChoice] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setChoice(saved);
      setError(null);
    }
  }, [open, handle, saved]);

  const selected = options.find((id) => id === choice);
  const disabled = choice === saved || (choice !== null && selected === undefined) || saving || !canSend || offline;
  const previewName = choice === null ? "Default avatar" : selected === undefined ? "Current avatar" : PORTRAIT_NAMES[selected];
  async function save() {
    if (disabled) return;
    setSaving(true);
    setError(null);
    try {
      if (agent === undefined) {
        const updated = await api.updateMe({ avatar_seed: choice });
        queries.setQueryData<MeResponse>(["me"], (old) => ({ ...old, ...updated }));
        saveSessionActor(updated.actor);
      } else {
        if (choice !== null && !isCatPortrait(choice)) return;
        await api.updateAgent(handle, { avatar_seed: choice });
      }
      void refreshActorQueries(queryRefresherOf(queries));
      onClose();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalDialog
      open={open}
      onClose={() => { if (!saving) onClose(); }}
      finalFocus={finalFocus}
      title={agent === undefined ? "Your avatar" : `Avatar for @${handle}`}
    >
      <div className="space-y-4 px-4 py-4">
        <div className="flex items-center gap-3">
          <Avatar handle={handle} agent={agent !== undefined} size="large" seed={choice} />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">@{handle}</p>
            <p className="text-sm text-ink-500 dark:text-ink-400">
              {previewName}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {options.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={choice === id}
              aria-label={PORTRAIT_NAMES[id]}
              title={PORTRAIT_NAMES[id]}
              disabled={saving}
              onClick={() => { setChoice(id); setError(null); }}
              className="relative flex items-center justify-center rounded-lg border border-ink-200 bg-white py-2 hover:bg-ink-50 aria-pressed:border-signal-500 aria-pressed:bg-signal-50 aria-pressed:ring-2 aria-pressed:ring-signal-500 dark:border-ink-700 dark:bg-ink-900 dark:hover:bg-ink-800 dark:aria-pressed:bg-signal-950"
            >
              <Avatar handle={handle} agent={agent !== undefined} size="medium" seed={id} />
              {choice === id && (
                <span className="absolute -top-1 -right-1 rounded-full bg-signal-600 p-0.5 text-white">
                  <Icon name="check" className="size-3.5" />
                </span>
              )}
            </button>
          ))}
        </div>
        {error !== null && <p role="alert" className={ALERT}>{error}</p>}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-200 px-4 py-3 dark:border-ink-700">
        <button type="button" className={QUIET_BUTTON} disabled={choice === null || saving}
          onClick={() => { setChoice(null); setError(null); }}>
          Reset to default
        </button>
        <div className="flex items-center gap-2">
          <button type="button" className={OUTLINE_BUTTON} disabled={saving} onClick={onClose}>Cancel</button>
          <button type="button" className={PRIMARY_BUTTON} disabled={disabled} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </footer>
    </ModalDialog>
  );
}
