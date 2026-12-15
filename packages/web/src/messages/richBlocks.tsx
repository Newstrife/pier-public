import type { ReactNode } from "react";

import type { MarkdownNode } from "./diagram.ts";
import { htmlBlockFor } from "./HtmlBlock.tsx";
import { taskViewFor } from "./TaskViewBlock.tsx";

/**
 * The blocks of code a Doc's body shows as something else (`DocReadingOptions.richBlock`), by their language:
 * `html` as a page (T-692), `pier-view` as a live view of Tasks (T-705, a trial: to end it, drop `taskViewFor`
 * here and delete what only it uses). Any other block is code.
 */
export function richBlockFor(node: MarkdownNode | undefined, code: ReactNode): ReactNode | undefined {
  return htmlBlockFor(node, code) ?? taskViewFor(node, code);
}
