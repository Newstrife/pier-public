import type { MessageDto, TaskDto } from "@pier/shared/protocol";

export interface ReleaseAnnouncement {
  readonly version: string;
  readonly total: string;
  readonly tasks: readonly { ref: string; prs: string; title: string | undefined }[];
}

/**
 * Only the Home summary from tasks/announceRelease.ts has a release-wide total and a list local to this Home.
 * Leave a workroom event or an unfamiliar format intact, including any detail we cannot account for.
 */
export function parseReleaseAnnouncement(
  message: Pick<MessageDto, "by_server" | "kind" | "content">,
  tasksByRef?: ReadonlyMap<string, Pick<TaskDto, "title">>,
): ReleaseAnnouncement | undefined {
  if (message.kind !== "event" || !message.by_server) return undefined;
  const match = /^is live at (v\d[\w.+-]* \([a-f0-9]{7}\)|[a-f0-9]{7}), with (\d+) new pull requests?\. From Tasks here: (.+)\.$/.exec(message.content);
  if (!match) return undefined;
  const [, version, total, list] = match;
  if (!version || !total || !list) return undefined;

  const tasks = [];
  for (const item of list.split(/, (?=T-)/)) {
    const pair = /^(T-[1-9]\d{0,14}) \((PRs? #\d+(?:, #\d+)*)\)$/.exec(item);
    if (!pair?.[1] || !pair[2]) return undefined;
    tasks.push({ ref: pair[1], prs: pair[2], title: tasksByRef?.get(pair[1])?.title });
  }
  return { version, total, tasks };
}
