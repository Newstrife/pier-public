import { MAX_ATTACHMENT_BYTES, type AttachmentDto } from "@pier/shared/protocol";
import type { UploadOptions } from "../api/upload.ts";
import { isAttachmentPath } from "./imagePreview.ts";

interface FileInfo {
  readonly id: string;
  readonly name: string;
  readonly size: number;
}

export interface ReadyFile extends FileInfo {
  readonly state: "ready";
  readonly path: string;
  readonly markdown: string;
}

export type DraftFile = ReadyFile | (FileInfo & { readonly file: File } & (
  | { readonly state: "uploading"; readonly controller: AbortController; readonly percent: number }
  | { readonly state: "failed"; readonly error: string }
));

export type Upload = (file: File, options: UploadOptions) => Promise<AttachmentDto>;

export function savedFiles(value: unknown): ReadyFile[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item: Partial<ReadyFile> | null): item is ReadyFile =>
    item?.state === "ready" && typeof item.id === "string" && typeof item.name === "string" &&
    typeof item.size === "number" && typeof item.markdown === "string" && typeof item.path === "string" &&
    isAttachmentPath(item.path));
}

interface DraftContent {
  readonly text: string;
  readonly files: readonly DraftFile[];
}

export function hasLocalFiles(draft: DraftContent): boolean {
  return draft.files.some((item) => item.state !== "ready");
}

export function draftContent({ text, files }: DraftContent): string {
  const links = files.flatMap((item) => item.state === "ready" ? [item.markdown] : []);
  // Keep unsent indentation when copying or comparing a draft. Sending still trims its body.
  return links.length === 0 ? text : [text.trimEnd(), links.join("\n")].filter(Boolean).join("\n\n");
}

export function canSubmitDraft(draft: DraftContent): boolean {
  return !hasLocalFiles(draft) && (draft.files.length > 0 || draft.text.trim() !== "");
}

export function oversize(file: FileInfo): string | undefined {
  return file.size > MAX_ATTACHMENT_BYTES ? `The file exceeds ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.` : undefined;
}
