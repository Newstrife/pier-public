/**
 * `GET /api/tasks/:ref/waiting-action`: what the request a Task waits for holds, for the owner, who alone approves it,
 * where its note does not say it in full (tasks/waitingAction.ts). For `publish_docs` (docs/publishRequest.ts), the
 * Docs the owner sees, as fixed when asked, and how many of them they do not see; the Task's page reads each one's
 * public text and warnings from there, and approves with `waiting_event_id` and what was seen of each.
 */

import { taskRef, type TaskWaitingActionReviewResponse } from "@pier/shared/protocol";

import { requireOwner } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import type { DbTx } from "../db/client.ts";
import { tasks } from "../db/schema.ts";
import { reviewHeldDocs } from "../docs/publishRequest.ts";
import { TaskConflictError, TaskNotFoundError } from "../errors.ts";
import { namedBy, visibleTaskIds } from "./taskView.ts";
import { heldActionOfEvent } from "./waitingAction.ts";

export async function reviewWaitingAction(tx: DbTx, actor: Actor, reference: string): Promise<TaskWaitingActionReviewResponse> {
  requireOwner(actor, "Only the owner, who approves it, reads what a Task's request holds.");
  const named = namedBy(reference);
  const [task] = named === undefined ? [] : await tx.select({ id: tasks.id, number: tasks.taskNumber, status: tasks.status, waitingEventId: tasks.waitingEventId }).from(tasks).where(named);
  if (task === undefined || !(await visibleTaskIds(tx, actor.id, [task.id])).has(task.id)) throw new TaskNotFoundError(reference);
  const asked = task.status === "waiting" ? await heldActionOfEvent(tx, task.waitingEventId) : undefined;
  if (asked === undefined || task.waitingEventId === null) throw new TaskConflictError(`${taskRef(task.number)} waits for no request that the server carries out.`);
  if (asked.held.kind !== "publish_docs") return { waiting_event_id: task.waitingEventId, kind: asked.held.kind };
  const review = await reviewHeldDocs(tx, actor, asked.held);
  return { waiting_event_id: task.waitingEventId, kind: "publish_docs", docs: review.docs, unseen_docs: review.unseen };
}
