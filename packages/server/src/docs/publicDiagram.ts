/**
 * Diagrams on a Doc's public page (T-666, docs/DESIGN.md §4.6 item 4).
 *
 * A ```mermaid block is drawn here, on the server, by Pele (the library the web
 * app draws diagrams with), into SVG that goes into the static page as it is:
 * the page keeps no scripts, and its CSP stays as it was. What Pele returns is
 * not trusted as it stands. It is cut into tags, attributes and text by a strict
 * grammar, every element, attribute and style declaration is held to a list of
 * what Pele draws shapes and words with, and the SVG is written anew from that.
 * Anything else, anywhere in a diagram, and the whole diagram stays the code
 * block it was. Nothing is stripped to make a diagram pass.
 *
 * The same pass gives the words a visitor reads in the drawing, one string per
 * label, so that preflight reads them as well as the source (Pele decodes
 * `#59;` and joins formatted runs, so the two can differ).
 *
 * A page draws at most `MAX_DIAGRAMS_PER_PAGE` diagrams, counting every attempt,
 * failed or not, and `MAX_DIAGRAM_BYTES_PER_PAGE` of SVG; the rest stay code.
 * Drawings are kept in a small cache keyed by their place on the page and their
 * source, so a page drawn again comes out byte for byte the same.
 */

import { render, type RenderOptions } from "pele";

export const MAX_DIAGRAMS_PER_PAGE = 30;
export const MAX_DIAGRAM_BYTES_PER_PAGE = 2_000_000;

/** As the web app's `DIAGRAM_OPTIONS`, and a fixed clock: no line for "today" in a Gantt chart that is never redrawn. */
const OPTIONS = {
  links: false,
  images: false,
  limit: 20_000,
  maxEdges: 1_000,
  outputLimit: 1_000_000,
  fontSize: 16,
  now: 0,
} as const satisfies RenderOptions;

export interface DrawnDiagram {
  /** The SVG as rewritten here, ready to go into the page. */
  readonly svg: string;
  /** What a visitor reads in it, one entry per label, entities decoded. */
  readonly texts: readonly string[];
  /** The width Pele drew it at, in CSS pixels. */
  readonly width: number;
}

/** Draws the diagrams of one page, in order, within the page's limits. Make one per page. */
export class DiagramBudget {
  #attempts = 0;
  #bytes = 0;

  /** The drawing of this source, or undefined when it stays a code block. */
  draw(source: string): DrawnDiagram | undefined {
    this.#attempts += 1;
    if (this.#attempts > MAX_DIAGRAMS_PER_PAGE) return undefined;
    const drawn = cachedDrawing(this.#attempts, source);
    if (drawn === undefined || this.#bytes + drawn.svg.length > MAX_DIAGRAM_BYTES_PER_PAGE) return undefined;
    this.#bytes += drawn.svg.length;
    return drawn;
  }
}

const CACHE_ENTRIES = 64;
const CACHE_BYTES = 8_000_000;
const cache = new Map<string, DrawnDiagram | null>();
let cachedBytes = 0;

const sizeOf = (drawn: DrawnDiagram | null | undefined): number => (drawn === null || drawn === undefined ? 0 : drawn.svg.length * 2);

function cachedDrawing(index: number, source: string): DrawnDiagram | undefined {
  // The place is in the key: it is in every id the drawing has.
  const key = `${index}\n${source}`;
  let drawn = cache.get(key);
  if (drawn === undefined) drawn = drawDiagram(source, `pd${index}-`) ?? null;
  else {
    cache.delete(key);
    cachedBytes -= sizeOf(drawn);
  }
  // The least recently used go first, until the newest fits in both limits.
  while (cache.size > 0 && (cache.size >= CACHE_ENTRIES || cachedBytes + sizeOf(drawn) > CACHE_BYTES)) {
    const [oldest, value] = cache.entries().next().value!;
    cache.delete(oldest);
    cachedBytes -= sizeOf(value);
  }
  cache.set(key, drawn);
  cachedBytes += sizeOf(drawn);
  return drawn ?? undefined;
}

/** Draws one diagram whose ids all start with `idPrefix`, or undefined when it cannot be drawn safely. */
export function drawDiagram(source: string, idPrefix: string): DrawnDiagram | undefined {
  let svg: string;
  try {
    svg = render(source, { ...OPTIONS, idPrefix }).svg;
  } catch {
    return undefined;
  }
  return rewriteSvg(svg, idPrefix);
}

/** The source of a Markdown code block that is a diagram (```mermaid, not empty), or undefined. */
export function diagramSourceOf(node: { readonly lang?: string | null; readonly value?: string }): string | undefined {
  if (node.lang !== "mermaid") return undefined;
  const source = node.value ?? "";
  return source.trim() === "" ? undefined : source;
}

/** Smaller than this, a wide diagram's words are too small to read: it keeps this share of its width and scrolls instead. */
const SMALLEST_SCALE = 0.7;
export const DIAGRAM_NOT_DRAWN = "The diagram could not be drawn.";

/** The page's HTML for a diagram: the drawing, or its source as code with a line saying why. */
export function publicDiagramHtml(source: string, drawn: DrawnDiagram | undefined, escapeHtml: (text: string) => string): string {
  if (drawn === undefined) {
    return `<figure class="pub-diagram pub-diagram-failed"><pre><code>${escapeHtml(source)}</code></pre><figcaption>${DIAGRAM_NOT_DRAWN}</figcaption></figure>`;
  }
  const smallest = Math.round(drawn.width * SMALLEST_SCALE);
  return `<figure class="pub-diagram"><div class="pub-diagram-scroll" style="--pub-diagram-min:${smallest}px">${drawn.svg}</div></figure>`;
}

/**
 * The look of a drawing, which Pele would otherwise write into each root (and
 * which is left out of it): the page's paper and ink, the web app's other inks.
 */
export const PUBLIC_DIAGRAM_CSS = `
.pub-diagram { margin: 0; }
.pub-body > * + .pub-diagram { margin-top: 1em; }
.pub-diagram-scroll { overflow-x: auto; max-width: 100%; }
.pub-diagram svg {
  display: block;
  margin: 0 auto;
  max-width: 100%;
  min-width: var(--pub-diagram-min);
  height: auto;
  --pele-bg: var(--bg);
  --pele-fg: var(--ink);
  --pele-muted: #78716c;
  --pele-line: #565b66;
  --pele-surface: #f4f1ec;
  --pele-surface-alt: #e8e3db;
  --pele-border: #a8a29a;
  --pele-accent: #c8531d;
  --_bg: var(--pele-bg); --_fg: var(--pele-fg); --_m: var(--pele-muted); --_l: var(--pele-line);
  --_s: var(--pele-surface); --_a: var(--pele-surface-alt); --_b: var(--pele-border); --_c: var(--pele-accent);
  --_r: 5px; --_fm: var(--font-code); --_hw: bold; --_tw: bold; --_w: bold;
  color: var(--_fg);
  font: 16px var(--font-reading);
  line-height: normal;
  letter-spacing: normal;
  word-spacing: normal;
  text-transform: none;
  direction: ltr;
}
@media (prefers-color-scheme: dark) {
  .pub-diagram svg {
    --pele-muted: #a8a29a;
    --pele-line: #a8a29a;
    --pele-surface: #262b36;
    --pele-surface-alt: #1e222b;
    --pele-border: #565b66;
    --pele-accent: #e57a42;
  }
}
.pub-diagram-failed figcaption { margin-top: 0.4em; color: var(--muted); font-size: 0.86rem; }
@media print {
  .pub-diagram-scroll { overflow: visible !important; }
  .pub-diagram svg { min-width: 0; break-inside: avoid; }
}
`;

// ---- Reading Pele's SVG ----

interface Element {
  readonly name: string;
  readonly attributes: readonly (readonly [string, string])[];
  readonly children: (Element | string)[];
}

class Refused extends Error {}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&([^;&]*);|&/g, (whole, name: string | undefined) => {
    if (name === undefined) throw new Refused("bare &");
    const named = ENTITIES[name];
    if (named !== undefined) return named;
    const numeric = /^#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}))$/.exec(name);
    if (numeric === null) throw new Refused(`entity ${whole}`);
    const code = numeric[1] !== undefined ? Number.parseInt(numeric[1], 16) : Number(numeric[2]);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw new Refused("code point");
    return String.fromCodePoint(code);
  });
}

// Characters no drawing needs, and some that change how text reads (bidi overrides).
// oxlint-disable-next-line no-control-regex -- control characters are what this is for.
const FORBIDDEN_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/u;

const START_TAG = /<([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z][a-zA-Z0-9:-]*="[^"<]*")*)\s*(\/?)>/y;
const ATTRIBUTE = /\s+([a-zA-Z][a-zA-Z0-9:-]*)="([^"<]*)"/g;
const END_TAG = /<\/([a-zA-Z][a-zA-Z0-9]*)\s*>/y;

/** Parses the whole string as one element, or refuses: no comments, declarations, CDATA or stray markup. */
export function parseSvg(svg: string): Element {
  const root: Element = { name: "", attributes: [], children: [] };
  const open: Element[] = [root];
  let at = 0;
  while (at < svg.length) {
    const parent = open[open.length - 1]!;
    if (svg[at] !== "<") {
      const end = svg.indexOf("<", at);
      const text = decode(svg.slice(at, end === -1 ? svg.length : end));
      if (FORBIDDEN_CHARACTERS.test(text)) throw new Refused("character");
      parent.children.push(text);
      at = end === -1 ? svg.length : end;
      continue;
    }
    END_TAG.lastIndex = at;
    const end = END_TAG.exec(svg);
    if (end !== null) {
      if (open.length === 1 || parent.name !== end[1]) throw new Refused("unmatched end tag");
      open.pop();
      at = END_TAG.lastIndex;
      continue;
    }
    START_TAG.lastIndex = at;
    const start = START_TAG.exec(svg);
    if (start === null) throw new Refused("markup");
    const attributes: (readonly [string, string])[] = [];
    const seen = new Set<string>();
    for (const [, name, value] of start[2]!.matchAll(ATTRIBUTE)) {
      if (seen.has(name!)) throw new Refused("repeated attribute");
      seen.add(name!);
      const decoded = decode(value!);
      if (FORBIDDEN_CHARACTERS.test(decoded)) throw new Refused("character");
      attributes.push([name!, decoded]);
    }
    const element: Element = { name: start[1]!, attributes, children: [] };
    parent.children.push(element);
    if (start[3] !== "/") open.push(element);
    at = START_TAG.lastIndex;
  }
  if (open.length !== 1) throw new Refused("unclosed element");
  const [only, ...rest] = root.children;
  if (typeof only !== "object" || rest.length > 0 || only.name !== "svg") throw new Refused("not one svg root");
  return only;
}

// ---- What a drawing may hold ----

const ELEMENTS = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "title", "desc", "defs", "linearGradient", "stop"]);
/** Elements whose text a visitor reads; the text of each is one label. */
const LABELS = new Set(["text", "title", "desc"]);

const NUMBER = String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?`;
const LENGTH = new RegExp(`^${NUMBER}(?:px|em|%)?$`);
const NUMBERS = new RegExp(`^(?:${NUMBER}%?(?:[\\s,]+|$))*$`);
const PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\seE+-]*$/;
const TRANSFORM = new RegExp(`^\\s*(?:(?:translate|scale|rotate|matrix|skewX|skewY)\\(\\s*(?:${NUMBER}[\\s,]*)*\\)\\s*)*$`);
const HEX = "#[0-9a-fA-F]{3,8}";
/** Pele's own colour variables, with a plain fallback when it gives one. */
const VARIABLE = `var\\(--(?:_[a-z]{1,3}|pele-[a-z0-9-]{1,40})(?:,\\s*(?:${HEX}|[a-zA-Z-]{1,30}|${NUMBER}(?:px|em)?))?\\)`;
const COLOUR = `(?:${HEX}|[a-zA-Z]{3,30}|(?:rgba?|hsla?)\\([0-9.,%\\s/deg+-]{1,60}\\)|${VARIABLE})`;
const COLOUR_ONLY = new RegExp(`^(?:${COLOUR}|color-mix\\(in srgb,\\s*${COLOUR}\\s+${NUMBER}%,\\s*${COLOUR}\\))$`);
const GRADIENT = /^url\(#([A-Za-z0-9_-]+)\)(?:\s+(.+))?$/;
const VARIABLE_ONLY = new RegExp(`^${VARIABLE}$`);

const oneOf = (...values: string[]) => (value: string) => values.includes(value);
const matches = (pattern: RegExp) => (value: string) => pattern.test(value);
const length = matches(LENGTH);
const numbers = matches(NUMBERS);
const weight = (value: string) => /^(?:normal|bold|bolder|lighter|[1-9]00)$/.test(value) || VARIABLE_ONLY.test(value);

/** Attributes kept, each with what its value may be; a paint is checked apart (it may point at a gradient). */
const ATTRIBUTES: Readonly<Record<string, (value: string) => boolean>> = {
  x: numbers, y: numbers, x1: length, x2: length, y1: length, y2: length, dx: numbers, dy: numbers,
  cx: length, cy: length, r: length, rx: length, ry: length, width: length, height: length,
  viewBox: numbers, points: numbers, d: matches(PATH), transform: matches(TRANSFORM),
  "font-size": length, "font-weight": weight, "font-style": oneOf("normal", "italic", "oblique"),
  "text-anchor": oneOf("start", "middle", "end"),
  "dominant-baseline": oneOf("auto", "middle", "central", "hanging", "alphabetic", "mathematical", "text-top", "text-bottom", "ideographic"),
  "text-decoration": oneOf("none", "underline", "line-through", "overline"),
  "stroke-width": length, "stroke-dasharray": numbers, "stroke-linecap": oneOf("butt", "round", "square"),
  "stroke-linejoin": oneOf("miter", "round", "bevel"), opacity: length, "fill-opacity": length, "stroke-opacity": length,
  "stop-opacity": length, offset: length, gradientUnits: oneOf("userSpaceOnUse", "objectBoundingBox"),
  "xml:space": oneOf("preserve", "default"),
};
const PAINTS = new Set(["fill", "stroke", "stop-color"]);
/** Pele's markers for its own use (node ids, icon names): not needed on the page, and not text a visitor reads. */
const DROPPED = new Set(["data-id", "data-icon"]);

/** Style declarations kept on any element, as `fill:#f00` from a `classDef`; the root's are below. */
const STYLE: Readonly<Record<string, (value: string) => boolean>> = {
  fill: matches(COLOUR_ONLY), stroke: matches(COLOUR_ONLY), color: matches(COLOUR_ONLY),
  "stroke-width": length, "stroke-dasharray": numbers, rx: (value) => length(value) || value === "var(--_r)", ry: length,
  "font-weight": weight, "font-style": oneOf("normal", "italic", "oblique"),
  "text-decoration": oneOf("none", "underline", "line-through", "overline"),
  opacity: length, "fill-opacity": length, "stroke-opacity": length,
};

/**
 * The root's style is the same for every drawing, and the page's stylesheet
 * gives it instead (`.pub-diagram svg`): it is checked to be only this, and left out.
 */
const ROOT_STYLE: Readonly<Record<string, (value: string) => boolean>> = {
  "max-width": oneOf("100%"), height: oneOf("auto"), color: oneOf("var(--_fg)"),
  font: matches(/^16px [a-zA-Z -]{1,40}$/), "font-family": matches(/^var\(--pele-font,[a-zA-Z -]{1,40}\)$/),
  "letter-spacing": oneOf("normal"), "word-spacing": oneOf("normal"), "text-transform": oneOf("none"), direction: oneOf("ltr"),
  ...Object.fromEntries(
    ["--_bg", "--_fg", "--_m", "--_l", "--_s", "--_a", "--_b", "--_c", "--_r", "--_fm", "--_hw", "--_tw", "--_w"].map((name) => [name, matches(VARIABLE_ONLY)]),
  ),
};

function declarations(style: string): (readonly [string, string])[] {
  return style
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const colon = part.indexOf(":");
      if (colon <= 0) throw new Refused("style");
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()] as const;
    });
}

function checkStyle(style: string, allowed: Readonly<Record<string, (value: string) => boolean>>): string {
  const kept = declarations(style).map(([property, value]) => {
    if (!Object.hasOwn(allowed, property) || !allowed[property]!(value)) throw new Refused(`style ${property}`);
    return `${property}:${value}`;
  });
  return kept.join(";");
}

const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeAttribute = (text: string) => escapeText(text).replaceAll('"', "&quot;");

/** Checks a drawing and writes it anew, or returns undefined when anything in it is not on the lists above. */
export function rewriteSvg(svg: string, idPrefix: string): DrawnDiagram | undefined {
  try {
    const root = parseSvg(svg);
    const ids = new Set<string>();
    const references: string[] = [];
    const texts: string[] = [];

    const write = (element: Element, depth: number): string => {
      if (!ELEMENTS.has(element.name)) throw new Refused(`element ${element.name}`);
      const classes = (element.attributes.find(([name]) => name === "class")?.[1] ?? "").split(/\s+/);
      // A Gantt chart's line for "today" would move with the clock; the fixed clock keeps it out, and so does this.
      if (classes.includes("pele-today")) return "";
      const isRoot = depth === 0;
      let out = `<${element.name}`;
      for (const [name, value] of element.attributes) {
        if (DROPPED.has(name)) continue;
        let kept: string | undefined;
        if (name === "class") {
          // Only Pele's own names: a `classDef` name could otherwise take a style of the page's.
          const own = classes.filter((one) => /^pele-[a-zA-Z0-9-]{1,60}$/.test(one));
          if (isRoot) own.unshift("pele");
          kept = own.length === 0 ? undefined : own.join(" ");
        } else if (name === "style") {
          const style = checkStyle(value, isRoot ? ROOT_STYLE : STYLE);
          kept = isRoot || style === "" ? undefined : style;
        } else if (name === "id") {
          if (!value.startsWith(idPrefix) || !/^[A-Za-z0-9_-]{1,120}$/.test(value) || ids.has(value)) throw new Refused("id");
          ids.add(value);
          kept = value;
        } else if (PAINTS.has(name)) {
          const gradient = GRADIENT.exec(value);
          if (gradient !== null) {
            references.push(gradient[1]!);
            if (gradient[2] !== undefined && !COLOUR_ONLY.test(gradient[2])) throw new Refused("paint");
          } else if (!COLOUR_ONLY.test(value) && value !== "none" && value !== "currentColor") throw new Refused("paint");
          kept = value;
        } else if (isRoot && name === "xmlns") {
          if (value !== "http://www.w3.org/2000/svg") throw new Refused("namespace");
          kept = value;
        } else if (isRoot && name === "role") {
          if (value !== "graphics-document document") throw new Refused("role");
          kept = value;
        } else if (isRoot && name === "aria-roledescription") {
          if (!/^[A-Za-z0-9-]{1,40}$/.test(value)) throw new Refused("role description");
          texts.push(value);
          kept = value;
        } else if (Object.hasOwn(ATTRIBUTES, name) && ATTRIBUTES[name]!(value)) {
          kept = value;
        } else {
          throw new Refused(`attribute ${name}`);
        }
        if (kept !== undefined) out += ` ${name}="${escapeAttribute(kept)}"`;
      }
      out += ">";
      if (LABELS.has(element.name)) {
        const label = textOf(element).trim();
        if (label !== "") texts.push(label);
      }
      for (const child of element.children) out += typeof child === "string" ? escapeText(child) : write(child, depth + 1);
      return `${out}</${element.name}>`;
    };

    const out = write(root, 0);
    if (references.some((id) => !ids.has(id))) throw new Refused("reference");
    const width = Number(root.attributes.find(([name]) => name === "width")?.[1]);
    if (!Number.isFinite(width) || width <= 0) throw new Refused("width");
    return { svg: out, texts, width };
  } catch (error) {
    if (error instanceof Refused) return undefined;
    throw error;
  }
}

/**
 * The text of an element and of everything in it, as one label. Runs of one
 * line join as they are; a tspan placed with its own `x` starts a new line,
 * which Pele made by wrapping at a space, so a space joins it back.
 */
function textOf(element: Element): string {
  return element.children
    .map((child, index) => {
      if (typeof child === "string") return child;
      const newLine = index > 0 && child.name === "tspan" && child.attributes.some(([name]) => name === "x");
      return (newLine ? " " : "") + textOf(child);
    })
    .join("");
}
