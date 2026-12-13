/**
 * Builds and injects a compact ASCII harbour lighthouse and build-commit HTML comment
 * at the top of `index.html` for anyone inspecting `View Source`.
 */

const VIEW_SOURCE_BANNER_SIGNATURE = "Pier - harbour workspace";
const DOCTYPE_PREFIX = /^<!doctype\s+html>\s*/i;
const HEX_SHA_PATTERN = /^[0-9a-f]{8,40}$/i;

/**
 * Normalizes a build commit or version label for safe inclusion inside an HTML comment.
 * Strips unsafe characters and collapses repeated hyphens so `--` never appears inside `<!-- ... -->`.
 */
export function sanitizeBuildCommit(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (trimmed === undefined || trimmed === "") return undefined;
  const shortened = HEX_SHA_PATTERN.test(trimmed) ? trimmed.slice(0, 7).toLowerCase() : trimmed;
  const cleaned = shortened
    .replace(/[^0-9A-Za-z._+/-]+/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned === "" ? undefined : cleaned;
}

/** Formats the View-Source ASCII harbour lighthouse comment with build commit metadata. */
export function formatViewSourceBanner(commit: string | undefined): string {
  const label = sanitizeBuildCommit(commit);
  const buildLine = label === undefined ? "build: source" : `commit: ${label}`;
  return [
    "<!--",
    "      . * .",
    `       /|\\      ${VIEW_SOURCE_BANNER_SIGNATURE}`,
    `      /_|_\\     ${buildLine}`,
    "       | |",
    "  =====| |====================",
    "   ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~",
    "-->",
  ].join("\n");
}

/**
 * Inserts the View-Source lighthouse banner right beneath `<!doctype html>` so HTML5
 * standards mode is preserved while the banner sits at the top of the document source.
 */
export function injectViewSourceBanner(html: string, commit: string | undefined): string {
  if (html.includes(VIEW_SOURCE_BANNER_SIGNATURE)) return html;
  const banner = formatViewSourceBanner(commit);
  const doctype = DOCTYPE_PREFIX.exec(html);
  if (doctype !== null) {
    return `<!doctype html>\n${banner}\n${html.slice(doctype[0].length)}`;
  }
  return `${banner}\n${html}`;
}

/** Names the `<meta>` that carries the commit this page was built from (T-579). */
export const BUILD_COMMIT_META = "pier-build-commit";
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/i;

/**
 * Adds `<meta name="pier-build-commit">` with the build's commit, so a page served from the service worker's
 * cache can tell it is older than the running server. Labels that are not a commit (local stamps) add nothing.
 */
export function injectBuildCommitMeta(html: string, commit: string | undefined): string {
  const trimmed = commit?.trim().toLowerCase();
  if (trimmed === undefined || !COMMIT_PATTERN.test(trimmed) || html.includes(`name="${BUILD_COMMIT_META}"`)) return html;
  const meta = `<meta name="${BUILD_COMMIT_META}" content="${trimmed}" />`;
  return html.includes("</head>") ? html.replace("</head>", `  ${meta}\n  </head>`) : html;
}

/** The part of `Document` the page's build commit is read from; the build config type-checks without the DOM. */
interface MetaSource {
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
}

/** The commit this page was built from, or undefined for a page built without one. */
export function readPageBuildCommit(doc: MetaSource | undefined): string | undefined {
  const content = doc?.querySelector(`meta[name="${BUILD_COMMIT_META}"]`)?.getAttribute("content")?.trim().toLowerCase();
  return content !== undefined && COMMIT_PATTERN.test(content) ? content : undefined;
}
