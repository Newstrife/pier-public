import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  computerFilterValue,
  DEFAULT_AGENT_LIST_FILTER,
  formatManageUsageSummary,
  type AgentListFilter,
} from "../manage/manageView.ts";
import { repeatingWakes, thenEvery } from "../runs/wakesSummary.ts";
import { AGENT_REVIEW_HASH, hashForConversation, hashForTarget, MANAGE_USAGE_HASH, type ManageSection } from "../routes.ts";
import { metricValue } from "../usage/workspaceUsage.ts";
import {
  BackLink,
  formatTime,
  HEADER,
  Icon,
  LINK,
  PAGE_TITLE,
} from "./bits.tsx";
import { StopButton } from "./StopButton.tsx";
import {
  useActors,
  useDisplayTimeZone,
  useManagedAgents,
  useManagedChannels,
  useNow,
  useRefreshWhenLimitsEnd,
  useRunners,
  useRuns,
  useSession,
  useWakes,
  useWorkspaceUsage,
} from "./session.ts";
import { Agents } from "./ManageAgents.tsx";
import { Channels } from "./ManageChannels.tsx";
import { ComputerPane } from "./ComputerPane.tsx";
import { usePane } from "./PaneContext.ts";
import { sidePaneMainClass } from "./SidePane.tsx";
import { Computers } from "./ManageComputers.tsx";
import { NOTE, SectionHead } from "./ManageShared.tsx";

/** Workspace settings: token usage entry, the computers that run agents, the agents, and who is in which channel. */
interface ManageProps {
  readonly pairCode: string | undefined;
  readonly section: ManageSection | undefined;
}

export function Manage({ pairCode, section }: ManageProps) {
  const { open, close } = usePane();
  const { effective: timeZone } = useDisplayTimeZone();
  const runnersQuery = useRunners({ cachedUsage: true });
  const agentsQuery = useManagedAgents();
  const actorsQuery = useActors();
  const channelsQuery = useManagedChannels();
  const runsQuery = useRuns();
  const wakesQuery = useWakes();
  const usageQuery = useWorkspaceUsage("14d", timeZone);

  const liveRuns = runsQuery.data?.runs ?? [];
  const queuedWakes = runsQuery.data?.queued ?? [];
  const limits = runsQuery.data?.limits ?? [];
  useRefreshWhenLimitsEnd(limits);
  const nowMs = useNow(true);

  const [agentFilter, setAgentFilter] = useState<AgentListFilter>(DEFAULT_AGENT_LIST_FILTER);
  const [agentFilterOpen, setAgentFilterOpen] = useState(false);

  const computersRef = useRef<HTMLElement>(null);
  const agentsRef = useRef<HTMLElement>(null);

  const usageSummary = useMemo(() => formatManageUsageSummary(usageQuery.data), [usageQuery.data]);

  const scrollToAgents = useRef(false);
  const filterAgentsByComputer = useCallback((runnerId: string) => {
    setAgentFilter({ ...DEFAULT_AGENT_LIST_FILTER, computer: computerFilterValue(runnerId) });
    setAgentFilterOpen(true);
    scrollToAgents.current = true;
    if (open) close();
  }, [open, close]);

  useEffect(() => {
    if (!open && scrollToAgents.current) {
      scrollToAgents.current = false;
      agentsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [open, agentFilter]);

  useEffect(() => {
    if (pairCode === undefined) return;
    computersRef.current?.scrollIntoView({ block: "start" });
  }, [pairCode]);

  // Wait for the rows above the destination to take up their space. Later refreshes leave the reader in place.
  const pending = runnersQuery.isPending || agentsQuery.isPending || channelsQuery.isPending || wakesQuery.isPending;
  useEffect(() => {
    if (section === undefined || pending) return;
    const target = document.getElementById(`manage-${section}`);
    if (target === null) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  }, [section, pending]);

  const openChannels = useMemo(
    () => (channelsQuery.data?.channels ?? []).filter((channel) => channel.archived_at == null),
    [channelsQuery.data?.channels],
  );

  return (
    <>
      <div className={`min-h-0 min-w-0 flex-col ${sidePaneMainClass(open)}`}>
        <header className={HEADER}>
          <BackLink />
          <h1 className={PAGE_TITLE}>Manage</h1>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-4xl space-y-6 px-3 py-4 sm:px-5 sm:py-5">
            <div className="space-y-2">
              <TokenUsageEntry summary={usageSummary} days={usageQuery.data?.days.map(({ total }) => metricValue(total.tokens, "all").value) ?? []} />
              <a href={AGENT_REVIEW_HASH} className={ENTRY}>
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-ink-900 dark:text-ink-100">Agent review</span>
                  <span className="text-xs text-ink-500 dark:text-ink-400">Review deliveries, costs and collaboration.</span>
                </span>
                <Icon name="next" className="size-4 shrink-0 text-ink-400 transition-transform group-hover:translate-x-0.5" />
              </a>
            </div>

            <Computers
              key={pairCode}
              sectionRef={computersRef}
              pairCode={pairCode}
              runnersQuery={runnersQuery}
              managedAgents={agentsQuery.data?.agents ?? []}
              runs={runsQuery.data === undefined ? undefined : liveRuns}
              queued={queuedWakes}
              limits={limits}
              nowMs={nowMs}
              onFilterAgentsByComputer={filterAgentsByComputer}
            />

            <Agents
              sectionRef={agentsRef}
              agentsQuery={agentsQuery}
              actors={actorsQuery.data?.actors ?? []}
              runners={runnersQuery.data?.runners ?? []}
              channels={openChannels}
              runs={liveRuns}
              queued={queuedWakes}
              limits={limits}
              nowMs={nowMs}
              filter={agentFilter}
              filterOpen={agentFilterOpen}
              onFilterChange={setAgentFilter}
              onFilterOpenChange={setAgentFilterOpen}
            />

            <RepeatingWakes query={wakesQuery} showEmpty={section === "repeating-wakes"} />

            <Channels
              initiallyOpen={section === "channels"}
              channelsQuery={channelsQuery}
              managedAgents={agentsQuery.data?.agents ?? []}
            />
          </div>
        </div>
      </div>
      {open && (
        <ComputerPane
          runnersQuery={runnersQuery}
          agents={agentsQuery.data?.agents ?? []}
          runs={runsQuery.data?.runs}
          queued={queuedWakes}
          limits={limits}
          nowMs={nowMs}
          onFilter={filterAgentsByComputer}
        />
      )}
    </>
  );
}

/**
 * The wakes agents set to come back again and again (`pier wake --every`), wherever the owner can see: one list
 * to find them all and call any off. The rule is in UTC, as the agent set it; the next time in this browser's.
 */
function RepeatingWakes({ query, showEmpty }: { readonly query: ReturnType<typeof useWakes>; readonly showEmpty: boolean }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const all = query.data?.wakes;
  const wakes = useMemo(() => repeatingWakes(all ?? []), [all]);
  if (wakes.length === 0 && !showEmpty) return null;
  return (
    <section id="manage-repeating-wakes" aria-labelledby="manage-repeating-wakes-heading" className="border-t border-ink-200 pt-4 dark:border-ink-800">
      <SectionHead id="manage-repeating-wakes-heading" title="Repeating wakes" count={wakes.length} />
      {wakes.length === 0 && (
        <p className={NOTE}>{query.isPending ? "Loading wakes…" : query.isError ? "Could not load wakes." : "No repeating wakes are scheduled."}</p>
      )}
      <p className={NOTE}>Agents come back to these conversations by a rule they set with pier wake --every, until it is called off.</p>
      <ul className="mt-2 divide-y divide-ink-100 dark:divide-ink-900">
        {wakes.map((wake) => (
          <li key={wake.number} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <StopButton
              label="Call off"
              ariaLabel={`Call off wake ${wake.number} of @${wake.agent_handle}`}
              confirm="Call it off now"
              busy="Calling off…"
              stop={() => api.cancelWake(wake.number).then(() => queries.invalidateQueries({ queryKey: ["wakes"] }))}
            >
              <p className="text-sm break-words text-ink-600 dark:text-ink-400">
                <a className="font-medium text-ink-900 hover:underline dark:text-ink-100" href={hashForTarget(`@${wake.agent_handle}`)}>
                  @{wake.agent_handle}
                </a>{" "}
                comes back to{" "}
                <a className={LINK} href={hashForConversation(wake.conversation)}>
                  {wake.conversation.target}
                </a>{" "}
                at <time dateTime={wake.due_at}>{formatTime(wake.due_at)}</time>
                {thenEvery(wake)} <span className="text-ink-400">(wake {wake.number})</span>
              </p>
              <p className="line-clamp-2 text-xs break-words text-ink-500" title={wake.reason}>
                {wake.reason}
              </p>
            </StopButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ENTRY = "group flex min-h-10 pointer-coarse:min-h-11 items-center justify-between gap-3 rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-sm shadow-2xs transition-colors hover:border-ink-300 hover:bg-ink-50/70 dark:border-ink-800 dark:bg-ink-950/60 dark:hover:border-ink-700 dark:hover:bg-ink-900/70";

function TokenUsageEntry({ summary, days }: { readonly summary: string; readonly days: readonly (number | null)[] }) {
  const max = Math.max(0, ...days.map((value) => value ?? 0));
  return (
    <a
      href={MANAGE_USAGE_HASH}
      className={ENTRY}
    >
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className="font-semibold text-ink-900 dark:text-ink-100">Token usage</span>
        <span aria-hidden="true" className="text-ink-300 dark:text-ink-600">
          ·
        </span>
        <span className="text-xs text-ink-500 tabular-nums dark:text-ink-400">{summary}</span>
      </span>
      {max > 0 && !days.includes(null) && (
        <span aria-hidden="true" className="ml-auto flex h-6 w-20 shrink-0 items-end gap-0.5 sm:w-28">
          {days.map((value, index) => (
            <span key={index} className="flex-1 rounded-t-xs bg-sky-700 dark:bg-sky-500" style={{ height: `${(value ?? 0) / max * 100}%` }} />
          ))}
        </span>
      )}
      <Icon
        name="next"
        className="size-4 shrink-0 text-ink-400 transition-transform group-hover:translate-x-0.5 group-hover:text-ink-600 dark:text-ink-500 dark:group-hover:text-ink-300"
      />
    </a>
  );
}
