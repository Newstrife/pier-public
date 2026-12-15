import type { PublicDocRefDto, PublicLinkingPageDto } from "@pier/shared/protocol";

import { hashForDoc } from "../routes.ts";
import { REF } from "./bits.tsx";

/**
 * What each Doc reference in a public text becomes for visitors (T-702), for the signed-in review only: the reference,
 * then its target's public title (a link) or `[unavailable]`. Visitors never see the references themselves.
 */
export function PublicDocRefs({ refs }: { readonly refs: readonly PublicDocRefDto[] }) {
  if (refs.length === 0) return null;
  return (
    <details className="rounded-md border border-ink-200 px-2.5 py-1.5 text-xs text-ink-600 dark:border-ink-800 dark:text-ink-300" data-public-doc-refs>
      <summary className="font-medium">
        Doc references ({refs.filter((each) => each.title !== null).length} of {refs.length} linked)
      </summary>
      <p className="mt-1 text-[11px] text-ink-500">
        Each link follows its Doc as it is published, updated or revoked. Shown as you can see them now; visitors never see the D numbers.
      </p>
      <ul className="mt-1.5 space-y-1">
        {refs.map((each) => (
          <li key={each.ref} className="flex min-w-0 items-baseline gap-1.5">
            <a className={REF} href={hashForDoc(each.ref)}>
              {each.ref}
            </a>
            <span aria-hidden="true">→</span>
            {each.title === null ? (
              <span className="font-mono text-[11px] text-ink-500">[unavailable]</span>
            ) : (
              <span className="min-w-0 truncate font-medium text-ink-800 dark:text-ink-100">{each.title}</span>
            )}
            {each.line !== null && <span className="shrink-0 text-[11px] text-ink-400">line {each.line}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What publishing a Doc also does, said beside every publish button (T-702). */
export const LINKED_FROM_NOTE =
  "Anyone who can open a public page that names this Doc can open it from there, and publishing it again after a revoke restores those links.";

/** The same, beside a button that publishes several Docs at once. */
export const LINKED_FROM_NOTE_MANY =
  "Anyone who can open a public page that names one of these Docs can open it from there, and publishing one again after a revoke restores those links.";

/**
 * The live public pages, among those the reader can see, that name a Doc and so link to it once it is published; the
 * note says what that means even when there are none, since the list is only what the reader can see now.
 */
export function PublicLinkedFrom({ pages, note = true }: { readonly pages: readonly PublicLinkingPageDto[]; readonly note?: boolean }) {
  if (!note && pages.length === 0) return null;
  return (
    <div className="text-xs text-ink-600 dark:text-ink-300" data-public-linked-from>
      {note && <p>{LINKED_FROM_NOTE}</p>}
      <p className={note ? "mt-1" : ""}>
        {pages.length === 0 ? "No live public page you can see names it now." : "Live public pages you can see that name it now:"}
      </p>
      {pages.length > 0 && (
        <ul className="mt-1 space-y-1">
          {pages.map((page) => (
            <li key={page.ref} className="flex min-w-0 items-baseline gap-1.5">
              <a className={REF} href={hashForDoc(page.ref)}>
                {page.ref}
              </a>
              <span className="min-w-0 truncate font-medium text-ink-800 dark:text-ink-100">{page.title}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
