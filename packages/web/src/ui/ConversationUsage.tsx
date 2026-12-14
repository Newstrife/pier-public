/**
 * The badge in a direct conversation's, a thread's or a Task's header: what the agents' Runs started for it spent
 * (T-586). Hidden while none has run. One click opens the details, loaded only then.
 */

import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { badgeLabel, badgeParts, conversationUsageKey } from "../usage/conversationUsage.ts";
import { Icon } from "./bits.tsx";
import { ModalDialog, Tip } from "./kit.tsx";
import { createLazyComponent, LazySlot } from "./LazySlot.tsx";
import { useSession } from "./session.ts";

const LazyConversationUsageDetails = createLazyComponent(async () => (await import("./ConversationUsageDetails.tsx")).ConversationUsageDetails);

/** Read again with the Runs: a change of them refreshes `conversation-usage` (`messages/timelineStore.ts`). */
export function ConversationUsageBadge({ conversationId, className = "" }: { readonly conversationId: string | undefined; readonly className?: string }) {
  const { api } = useSession();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const summary = useQuery({
    queryKey: [...conversationUsageKey(conversationId ?? ""), "summary"],
    queryFn: () => api.conversationUsageSummary(conversationId ?? ""),
    enabled: conversationId !== undefined,
  });
  const total = summary.data?.conversation_id === conversationId ? summary.data?.total : undefined;
  const text = total === undefined ? null : badgeParts(total);
  if (conversationId === undefined || total === undefined || text === null) return null;
  const label = badgeLabel(total);
  return (
    <>
      <Tip label={label}>
        <button
          ref={buttonRef}
          type="button"
          data-conversation-usage={conversationId}
          aria-haspopup="dialog"
          aria-label={label}
          onClick={() => setOpen(true)}
          className={`inline-flex shrink-0 items-center gap-1 rounded-md border border-ink-200 bg-white px-1.5 py-0.5 text-xs font-medium text-ink-600 tabular-nums transition-colors pointer-coarse:min-h-8 hover:border-ink-300 hover:bg-ink-100 dark:border-ink-700 dark:bg-ink-800 dark:text-ink-300 dark:hover:border-ink-500 ${className}`}
        >
          <Icon name="runs" className="size-3.5" />
          <span className="whitespace-nowrap">
            {text.spent}
            <span className="max-sm:hidden"> · {text.runs}</span>
          </span>
        </button>
      </Tip>
      <ModalDialog
        open={open}
        onClose={() => setOpen(false)}
        finalFocus={() => (buttonRef.current?.isConnected === true ? buttonRef.current : true)}
        size="wide"
        title="Agents' usage here"
        subtitle="Every Run started for this conversation, by any agent."
      >
        {open && (
          <LazySlot resetKey={`conversation-usage:${conversationId}`} label="usage details" loadingLabel="Loading usage…" compact>
            <LazyConversationUsageDetails conversationId={conversationId} />
          </LazySlot>
        )}
      </ModalDialog>
    </>
  );
}
