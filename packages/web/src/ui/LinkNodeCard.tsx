/**
 * One item of a Map (T-679) or of its outline: a Task, a Doc, a message or a thread, with its name, its status, who
 * has it or wrote it, and its title. A Task's card takes the colour of its status; ◎ puts a Task or a Doc at the center.
 */

import { parseRef, type LinkNodeDto, type LinkTaskNodeDto } from "@pier/shared/protocol";

import { hashForTaskView } from "../routes.ts";
import { hashForDoc, hashForDocLinks, hashForRef, hashForTarget, withMessage } from "../routeHash.ts";
import { collabParts, nodeLabel, nodeTitle } from "../tasks/links.ts";
import { CHIP, Icon, LINK, REF, TONE } from "./bits.tsx";
import { HandleAvatar, STATUS_SURFACE, TONE_OF_STATUS } from "./mapBits.tsx";
import { useSession } from "./session.ts";
import { TASK_STATUS_TONE } from "./TaskPanel.tsx";
import { PlaceLink, TaskLink } from "./TaskLink.tsx";

export const MUTED = "text-ink-500 dark:text-ink-400";

/** Where a message reference opens: as the page links it, or its conversation at that message. */
function messageHash(ref: string, conversationTarget: string, seq: number, me: string): string {
  const parsed = parseRef(ref);
  return (parsed === undefined ? undefined : hashForRef(parsed, me)) ?? withMessage(hashForTarget(conversationTarget), seq);
}

export function RefLink({ text, me }: { readonly text: string; readonly me: string }) {
  const parsed = parseRef(text);
  const href = parsed === undefined ? undefined : hashForRef(parsed, me);
  if (href === undefined) return <span className="font-mono">{text}</span>;
  return (
    <PlaceLink href={href} className={`font-mono ${LINK}`}>
      {text}
    </PlaceLink>
  );
}

const statusText = (status: LinkTaskNodeDto["status"]): string => status.replace("_", " ");

/** Who a card is about: a Task's assignee, a message's or a thread's author. */
const personOf = (node: LinkNodeDto): string | null =>
  node.kind === "task" ? node.assignee : node.kind === "message" || node.kind === "thread" ? node.sender_handle : null;

/** Where a node opens, by its name. */
export function NodeName({ node, className = "" }: { readonly node: LinkNodeDto; readonly className?: string }) {
  const { me } = useSession();
  if (node.kind === "task") {
    return node.title === null ? (
      <span className={`${REF} ${className}`} title="You cannot see this Task">{node.ref}</span>
    ) : (
      <TaskLink taskRef={node.ref} className={`${REF} hover:border-ink-500 ${className}`} />
    );
  }
  if (node.kind === "doc") {
    return (
      <PlaceLink href={hashForDoc(node.ref)} className={`${REF} hover:border-ink-500 ${className}`}>
        {node.ref}
      </PlaceLink>
    );
  }
  return (
    <PlaceLink href={messageHash(node.kind === "thread" ? node.root : node.ref, node.conversation_target, node.seq, me.handle)} className={`min-w-0 truncate font-mono text-xs ${LINK} ${className}`}>
      {nodeLabel(node)}
    </PlaceLink>
  );
}

/**
 * A card: `center` for the one the Map is about, larger; `full` in the outline, with its pull requests, reports and
 * how it was worked on in full.
 */
export function NodeCard({ node, center = false, full = false }: { readonly node: LinkNodeDto; readonly center?: boolean; readonly full?: boolean }) {
  const { me } = useSession();
  const title = nodeTitle(node);
  const person = personOf(node);
  const surface =
    node.kind === "task"
      ? STATUS_SURFACE[TONE_OF_STATUS[node.status]]
      : "bg-white ring-ink-200 dark:bg-ink-900 dark:ring-ink-700";
  return (
    <div
      data-link-node={node.id}
      className={`min-w-0 rounded-lg ring-1 ${surface} ${center ? "px-3.5 py-3 shadow-sm ring-2" : "px-2.5 py-2"}`}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Icon name={node.kind === "task" ? "task" : node.kind === "doc" ? "docs" : node.kind === "thread" ? "thread" : "hash"} className={`size-3.5 shrink-0 ${MUTED}`} />
        <NodeName node={node} />
        {node.kind === "task" && (
          <span className={`${CHIP} min-w-0 shrink truncate whitespace-nowrap ${TASK_STATUS_TONE[node.status]}`}>{statusText(node.status)}</span>
        )}
        {node.kind === "task" && !full && node.prs.length > 0 && (
          <span className={`${CHIP} shrink-0 whitespace-nowrap ${TONE.emerald}`} title={node.prs.map((pr) => `${pr.pr} ${pr.state}`).join(", ")}>
            {node.prs.length} PR
          </span>
        )}
        <span className="ml-auto" />
        {person !== null && <HandleAvatar handle={person} size={center ? "tiny" : "icon"} />}
        {((node.kind === "task" && node.title !== null) || node.kind === "doc") && !center && (
          <a
            href={node.kind === "doc" ? hashForDocLinks(node.ref) : hashForTaskView(node.ref, "links")}
            aria-label={`Center the map on ${node.ref}`}
            title={`Center on ${node.ref}`}
            data-link-center={node.ref}
            className={`shrink-0 rounded px-1 text-sm leading-5 ${MUTED} hover:bg-ink-100 hover:text-ink-800 dark:hover:bg-ink-800 dark:hover:text-ink-100`}
          >
            ◎
          </a>
        )}
      </div>
      {title !== null && (
        <p title={full ? undefined : title} className={`mt-1 line-clamp-2 text-ink-800 dark:text-ink-100 ${center ? "text-[15px] leading-snug font-semibold" : "text-[13px] leading-[1.35]"}`}>
          {title}
        </p>
      )}
      {full && node.kind === "task" && (node.prs.length > 0 || node.reports.length > 0) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {node.prs.map((pr) =>
            pr.url === null ? (
              <span key={pr.pr} className={`${CHIP} ${TONE.neutral}`}>{pr.pr}</span>
            ) : (
              <a key={pr.pr} href={pr.url} target="_blank" rel="noreferrer" className={`${CHIP} ${pr.state === "merged" ? TONE.emerald : TONE.sea}`}>
                {pr.pr.slice(pr.pr.indexOf("#"))} {pr.state}
                {pr.deployed === undefined ? "" : pr.deployed ? " · on this server" : " · not in this build"}
              </a>
            ),
          )}
          {node.reports.map((report) => (
            <span key={report.kind} className={MUTED}>
              {report.kind === "result" ? "result" : report.kind === "waiting" ? "asked" : "announced"} in <RefLink text={report.ref} me={me.handle} />
            </span>
          ))}
        </div>
      )}
      {node.kind === "task" && <CollabLine node={node} short={!full} />}
    </div>
  );
}

/** How the Task was worked on, one line; it opens the Task's map, where its flow tells each step in full. */
function CollabLine({ node, short }: { readonly node: LinkTaskNodeDto; readonly short: boolean }) {
  const parts = collabParts(node, short);
  if (parts.length === 0) return null;
  const all = collabParts(node).join(" · ");
  return (
    <a
      href={hashForTaskView(node.ref, "links")}
      data-link-collab={node.ref}
      title={`${all}\nOpen the map of ${node.ref}`}
      className={`mt-0.5 block hover:text-ink-800 hover:underline dark:hover:text-ink-100 ${MUTED} ${short ? "truncate text-[11px] leading-4" : "text-xs"}`}
    >
      {parts.join(" · ")}
    </a>
  );
}
