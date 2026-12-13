/**
 * Where a link to a Doc's section lands (T-556): `D-46 §7「4. 提议」` names section 7 by its number and its heading.
 * The number is the outline's (`pier doc show --outline`), and changes when headings are added above it; the
 * heading is what the writer meant. So the heading wins when exactly one heading matches it, the way
 * `pier doc show --section '<text>'` finds one, and the number is only the fallback. The hover card, the side
 * pane and the page all decide with `landDocSection`, so none of them shows one section and opens another.
 */

import { docStructure, findSection, type DocSection } from "@pier/shared/protocol";

import { findHeadingForSectionParam, type DocHeading } from "./toc.ts";

/** The outline number of a section parameter (`§7`), or undefined for a slug. */
export function sectionNumberOf(section: string | undefined): number | undefined {
  const match = /^§([1-9]\d{0,5})$/.exec(section?.trim() ?? "");
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

export type SectionLanding =
  /** The heading named, or the number or slug alone when no heading was named. `number` is its outline number. */
  | { readonly kind: "found"; readonly heading: DocHeading; readonly number: number | undefined }
  /** The heading named matches none (`missing`) or several (`ambiguous`): it lands on the section of that number. */
  | {
      readonly kind: "fallback";
      readonly heading: DocHeading;
      readonly number: number;
      readonly title: string;
      readonly reason: "missing" | "ambiguous";
    }
  /** Neither the heading nor the number names a section of the Doc now. */
  | { readonly kind: "lost"; readonly section: string; readonly title: string | undefined };

function headingOfSection(headings: readonly DocHeading[], content: string, section: DocSection): DocHeading | undefined {
  // The outline records the start of the line. Markdown records the first # after any indentation.
  const marker = content.indexOf("#", section.start);
  return headings.find((heading) => heading.startOffset === marker);
}

/**
 * Where `?section=<section>&heading=<title>` lands in a Doc whose text is `content` and whose rendered headings are
 * `headings` (`extractDocOutline`). Undefined when no section is asked for.
 */
export function landDocSection(
  headings: readonly DocHeading[],
  content: string,
  section: string | undefined,
  title?: string,
): SectionLanding | undefined {
  const asked = section?.trim() ?? "";
  if (asked === "") return undefined;
  const structure = docStructure(content);
  const numberOf = (heading: DocHeading): number | undefined => {
    const index = structure.sections.findIndex((entry) => content.indexOf("#", entry.start) === heading.startOffset);
    return index === -1 ? undefined : index + 1;
  };
  const named = title?.trim() ?? "";
  if (named !== "") {
    // A heading that is only a number (`## 2`) is named by its text here, not taken for an outline number.
    // (`findSection` drops a leading `#` before it compares text.)
    const byTitle = findSection(structure, /^§?\s*\d+$/.test(named) ? `# ${named}` : named);
    const heading = byTitle.found === null ? undefined : headingOfSection(headings, content, byTitle.found);
    if (heading !== undefined) return { kind: "found", heading, number: numberOf(heading) };
    const reason = byTitle.found === null && byTitle.candidates.length > 1 ? "ambiguous" : "missing";
    const number = sectionNumberOf(asked);
    const entry = number === undefined ? undefined : structure.sections[number - 1];
    const fallback = entry === undefined ? undefined : headingOfSection(headings, content, entry);
    if (number !== undefined && fallback !== undefined) return { kind: "fallback", heading: fallback, number, title: named, reason };
    return { kind: "lost", section: asked, title: named };
  }
  const heading = findHeadingForSectionParam(headings, asked, content);
  return heading === undefined ? { kind: "lost", section: asked, title: undefined } : { kind: "found", heading, number: numberOf(heading) };
}

/**
 * The line a reader sees when the link did not land where it said: undefined when it did. It names where the page
 * is now, never claims to have reached the section asked for, and sends the reader to the outline when nothing matched.
 */
export function sectionLandingNote(landing: SectionLanding | undefined): string | undefined {
  if (landing === undefined || landing.kind === "found") return undefined;
  if (landing.kind === "fallback") {
    const why = landing.reason === "ambiguous" ? "matches more than one heading" : "is not a heading here now";
    return `“${landing.title}” ${why}; showing §${landing.number} “${landing.heading.text}” instead.`;
  }
  const asked = landing.title === undefined ? landing.section : `${landing.section} “${landing.title}”`;
  return `${asked} is not in this Doc now. Find it in the outline.`;
}
