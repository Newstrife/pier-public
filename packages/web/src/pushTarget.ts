import { DOC_REF_PATTERN, TASK_REF_PATTERN, UUID_PATTERN, type PushOpen } from "@pier/shared/protocol";

/** What a notification opens: the Task whose question it is, a message, or a comment on a Doc. */
export type PushTarget = { readonly kind: "task"; readonly ref: string } | PushOpen;

const NUMBER = /^[1-9]\d{0,14}$/;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/**
 * The target a push, or the data of a notification shown for one, names: `ref` for a Task's question (also what
 * notifications shown by an older worker carry), `open` for a message or a Doc comment. Undefined for anything else.
 */
export function pushTargetOf(data: unknown): PushTarget | undefined {
  if (!isRecord(data)) return undefined;
  const open = data["open"];
  if (open !== undefined) {
    if (!isRecord(open)) return undefined;
    const { kind } = open;
    if (kind === "message") {
      const { conversation, seq } = open;
      return typeof conversation === "string" && UUID_PATTERN.test(conversation) && isNumber(seq)
        ? { kind, conversation: conversation.toLowerCase(), seq }
        : undefined;
    }
    if (kind === "doc_comment") {
      const { doc, comment } = open;
      return typeof doc === "string" && DOC_REF_PATTERN.test(doc) && isNumber(comment)
        ? { kind, doc: doc.toUpperCase(), comment }
        : undefined;
    }
    return undefined;
  }
  const ref = data["ref"];
  return typeof ref === "string" && TASK_REF_PATTERN.test(ref) ? { kind: "task", ref: ref.toUpperCase() } : undefined;
}

/** The notification's data for a target, in the shape `pushTargetOf` reads back. */
export function pushTargetData(actorId: string, target: PushTarget): Record<string, unknown> {
  return target.kind === "task" ? { actorId, ref: target.ref } : { actorId, open: target };
}

/** One notification per Task question, per conversation, per Doc's comments: a newer one replaces the older. */
export function pushTargetTag(target: PushTarget | undefined): string {
  if (target === undefined) return "pier";
  if (target.kind === "task") return `pier-task-${target.ref}`;
  return target.kind === "message" ? `pier-conv-${target.conversation}` : `pier-doc-${target.doc}`;
}

/** The part of `#/push/<actor id>/…` after the actor's id: `T-5`, `m/<conversation id>/<seq>`, `D-12/c/<comment>`. */
export function pushTargetPath(target: PushTarget): string {
  if (target.kind === "task") return target.ref;
  return target.kind === "message" ? `m/${target.conversation}/${target.seq}` : `${target.doc}/c/${target.comment}`;
}

/** Reads back `pushTargetPath`; undefined for anything else. */
export function pushTargetFromPath(path: string): PushTarget | undefined {
  const parts = path.split("/");
  const [first = "", second = "", third = ""] = parts;
  if (parts.length === 1 && TASK_REF_PATTERN.test(first)) return { kind: "task", ref: first.toUpperCase() };
  if (parts.length !== 3 || !NUMBER.test(third)) return undefined;
  if (first === "m" && UUID_PATTERN.test(second)) return { kind: "message", conversation: second.toLowerCase(), seq: Number(third) };
  if (second === "c" && DOC_REF_PATTERN.test(first)) return { kind: "doc_comment", doc: first.toUpperCase(), comment: Number(third) };
  return undefined;
}
