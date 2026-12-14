import { describe, expect, it, vi } from "vitest";

import { DiagramBudget, drawDiagram, MAX_DIAGRAM_BYTES_PER_PAGE, MAX_DIAGRAMS_PER_PAGE, rewriteSvg } from "./publicDiagram.ts";
import { inspectPublicMarkdown, renderPublicMarkdownBody } from "./publicMarkdown.ts";

/** One diagram of each kind Pele draws that the Pier Press articles or a reader are likely to write. */
const KINDS: Readonly<Record<string, string>> = {
  flowchart: "flowchart LR\n  A[Start] --> B{Ok?}\n  B -->|yes| C((Done))\n  B -.-> D[(DB)]\n  classDef hot fill:#f00,stroke:#0f0,color:#00f\n  class C hot\n  style D fill:#ff0,stroke-width:4px",
  sequence: "sequenceDiagram\n  participant A as Alice\n  actor B\n  A->>+B: hi\n  B-->>-A: yo\n  Note over A,B: note\n  loop every min\n    A-)B: ping\n  end",
  class: "classDiagram\n  class Animal {\n    +String name\n    +eat() void\n  }\n  Animal <|-- Dog",
  state: "stateDiagram-v2\n  [*] --> A\n  A --> B: go\n  state B {\n    [*] --> C\n  }\n  B --> [*]",
  er: "erDiagram\n  CUSTOMER ||--o{ ORDER : places",
  gantt: "gantt\n  dateFormat YYYY-MM-DD\n  section A\n  Task1 :a1, 2026-01-01, 3d\n  Task2 :after a1, 2d",
  pie: 'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85',
  journey: "journey\n  title Day\n  section Work\n    Code: 5: Me",
  gitGraph: "gitGraph\n  commit\n  branch dev\n  commit\n  checkout main\n  merge dev",
  mindmap: "mindmap\n  root((Pier))\n    Tasks\n    Docs",
  timeline: "timeline\n  title History\n  2024 : A\n  2025 : B",
  quadrantChart: "quadrantChart\n  x-axis Low --> High\n  y-axis Low --> High\n  P1: [0.3, 0.6]",
  xychart: 'xychart-beta\n  x-axis [jan, feb]\n  y-axis "Rev" 0 --> 100\n  bar [10, 50]\n  line [20, 40]',
  sankey: "sankey-beta\nA,B,10\nA,C,5\nB,D,7",
  block: "block-beta\n  columns 2\n  a b",
  c4: 'C4Context\n  Person(u, "User")\n  System(s, "Sys")\n  Rel(u, s, "Uses")',
  architecture: "architecture-beta\n  group api(cloud)[API]\n  service db(database)[DB] in api",
  kanban: "kanban\n  todo[Todo]\n    t1[Write]",
  radar: "radar-beta\n  axis a, b, c\n  curve x{1,2,3}",
  treemap: 'treemap-beta\n"A"\n  "B": 10',
};

/** A drawing that is all right, to change one thing in at a time. */
const GOOD =
  '<svg xmlns="http://www.w3.org/2000/svg" class="pele pele-flowchart" viewBox="0 0 10 10" width="10" height="10" style="max-width:100%;height:auto;--_fg:var(--pele-fg,#1f1f1f)" role="graphics-document document" aria-roledescription="flowchart">' +
  '<defs><linearGradient id="pd1-g" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="var(--pele-series-1,#fff)"/></linearGradient></defs>' +
  '<g class="pele-node" data-id="A" transform="translate(1,2)"><rect x="0" y="0" width="5" height="5" fill="url(#pd1-g) var(--_s)" style="rx:var(--_r);fill:#f00"/>' +
  '<text class="pele-label" x="0" y="5" text-anchor="middle">A &amp; B</text></g></svg>';

/** The drawings of one page, in order. */
function page(sources: readonly string[]): (string | undefined)[] {
  const budget = new DiagramBudget();
  return sources.map((source) => budget.draw(source)?.svg);
}

/** A long chain of labelled nodes, a few hundred kilobytes of SVG. */
function big(tag: string): string {
  return `flowchart LR\n${Array.from({ length: 400 }, (_, index) => `  ${tag}${index}[label ${index}] --> ${tag}${index + 1}`).join("\n")}`;
}

describe("drawing a diagram for a public page", () => {
  it.each(Object.entries(KINDS))("draws a %s and writes it anew from what it allows", (_kind, source) => {
    const drawn = drawDiagram(source, "pd1-");
    expect(drawn).toBeDefined();
    expect(drawn!.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" class="pele( pele-[\w-]+)*"/);
    expect(drawn!.svg).not.toMatch(/<(script|style|foreignObject|a|image|use|iframe)[\s>]|\son\w+=|href=|data-id=|style="max-width/i);
    expect(drawn!.width).toBeGreaterThan(0);
    expect(drawn!.texts.length).toBeGreaterThan(0);
  });

  it("keeps a gradient that points at its own id", () => {
    expect(rewriteSvg(GOOD, "pd1-")?.svg).toContain('fill="url(#pd1-g) var(--_s)"');
  });

  it.each([
    ["a script", GOOD.replace("</svg>", "<script>alert(1)</script></svg>")],
    ["a style element", GOOD.replace("<defs>", "<style>*{}</style><defs>")],
    ["a foreignObject", GOOD.replace("</svg>", "<foreignObject><p>x</p></foreignObject></svg>")],
    ["a link", GOOD.replace("<g class", '<a href="https://x"><g class').replace("</g></svg>", "</g></a></svg>")],
    ["an image", GOOD.replace("</svg>", '<image href="https://x/a.png"/></svg>')],
    ["an event attribute", GOOD.replace("<rect ", '<rect onclick="alert(1)" ')],
    ["an href", GOOD.replace("<rect ", '<rect href="#x" ')],
    ["an unknown attribute", GOOD.replace("<rect ", '<rect filter="url(#f)" ')],
    ["a style with a url", GOOD.replace("fill:#f00", "fill:url(https://x)")],
    ["a style it does not know", GOOD.replace("fill:#f00", "position:fixed")],
    ["a font family", GOOD.replace("fill:#f00", "font-family:x")],
    ["an escaped style", GOOD.replace("fill:#f00", "fill:\\75rl(x)")],
    ["a root style it does not know", GOOD.replace("height:auto", "height:auto;background:red")],
    ["a paint that is no colour", GOOD.replace('fill="url(#pd1-g) var(--_s)"', 'fill="expression(alert(1))"')],
    ["a reference to an id it does not have", GOOD.replace('fill="url(#pd1-g)', 'fill="url(#pd1-h)')],
    ["an id of another diagram", GOOD.replace('id="pd1-g"', 'id="pd2-g"').replace("url(#pd1-g)", "url(#pd2-g)")],
    ["the same id twice", GOOD.replace("</defs>", '<linearGradient id="pd1-g"></linearGradient></defs>')],
    ["a comment", GOOD.replace("</svg>", "<!-- x --></svg>")],
    ["CDATA", GOOD.replace("A &amp; B", "<![CDATA[x]]>")],
    ["an unknown entity", GOOD.replace("&amp;", "&nbsp;")],
    ["a bare ampersand", GOOD.replace("&amp;", "&")],
    ["a direction override", GOOD.replace("A &amp; B", "A ‮ B")],
    ["a tag closed in the wrong order", GOOD.replace("</g></svg>", "</svg></g>")],
    ["an element left open", GOOD.replace("</svg>", "")],
    ["a second root", `${GOOD}<svg></svg>`],
    ["text outside the root", `${GOOD}x`],
    ["a root that is not svg", GOOD.replace(/^<svg/, "<g").replace(/<\/svg>$/, "</g>")],
    ["an attribute in single quotes", GOOD.replace('x="0" y="0"', "x='0' y=\"0\"")],
    ["a repeated attribute", GOOD.replace('x="0"', 'x="0" x="1"')],
  ])("refuses the whole drawing when it holds %s", (_what, svg) => {
    expect(rewriteSvg(GOOD, "pd1-")).toBeDefined();
    expect(rewriteSvg(svg, "pd1-")).toBeUndefined();
  });

  it("leaves out Pele's node ids and class names it did not make, and the root's style", () => {
    const drawn = rewriteSvg(GOOD.replace('class="pele-node"', 'class="pele-node pub-toc hot"'), "pd1-")!;
    expect(drawn.svg).toContain('<g class="pele-node" transform="translate(1,2)">');
    expect(drawn.svg).not.toContain("data-id");
    expect(drawn.svg).not.toContain("max-width");
    expect(drawn.svg).toContain('style="rx:var(--_r);fill:#f00"');
  });

  it("gives the words a visitor reads, decoded, one per label", () => {
    const drawn = drawDiagram('flowchart LR\n  A["pier#95;usr#95;abc"] --> B["one <b>bold</b> word"]', "pd1-")!;
    expect(drawn.texts).toEqual(expect.arrayContaining(["pier_usr_abc", "one bold word"]));
    const wrapped = drawDiagram(`flowchart LR\n  A["${"word ".repeat(20).trim()}"]`, "pd1-")!;
    expect(wrapped.svg).toContain("<tspan");
    expect(wrapped.texts).toContain("word ".repeat(20).trim());
  });

  it("draws links and click handlers as plain shapes", () => {
    const drawn = drawDiagram('flowchart LR\n  A --> B\n  click A "javascript:alert(1)"\n  click B "https://evil.example"', "pd1-")!;
    expect(drawn.svg).not.toMatch(/javascript|evil|href/);
  });

  it("draws a Gantt chart the same whatever the day, with no line for today", () => {
    vi.useFakeTimers();
    try {
      const source = "gantt\n  dateFormat YYYY-MM-DD\n  section A\n  T1 :a1, 2026-12-01, 30d";
      vi.setSystemTime(new Date("2026-12-10T00:00:00Z"));
      const first = drawDiagram(source, "pd1-")!.svg;
      vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
      expect(drawDiagram(source, "pd1-")!.svg).toBe(first);
      expect(first).not.toContain("pele-today");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives the same diagram twice on a page ids of its own each time", () => {
    const budget = new DiagramBudget();
    const first = budget.draw(KINDS.sankey!)!;
    const second = budget.draw(KINDS.sankey!)!;
    const ids = [...`${first.svg}${second.svg}`.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(first.svg).toContain('id="pd1-');
    expect(second.svg).toContain('id="pd2-');
  });

  it("draws a page the same, cold or cached, whatever came before on the page", () => {
    const cold = page([KINDS.pie!, KINDS.sankey!]);
    expect(page([KINDS.pie!, KINDS.sankey!])).toEqual(cold);
    const swapped = page([KINDS.sankey!, KINDS.pie!]);
    expect(swapped[0]).toBe(drawDiagram(KINDS.sankey!, "pd1-")!.svg);
    expect(swapped[1]).toBe(drawDiagram(KINDS.pie!, "pd2-")!.svg);
  });

  it("counts every attempt, drawn or not, toward the page's limit", () => {
    const budget = new DiagramBudget();
    expect(budget.draw("flowchart LR\n  A -->")).toBeUndefined();
    for (let index = 2; index <= MAX_DIAGRAMS_PER_PAGE; index += 1) expect(budget.draw(`flowchart LR\n  A${index} --> B`)).toBeDefined();
    expect(budget.draw("flowchart LR\n  A --> B")).toBeUndefined();
  });

  it("stops drawing when the page's drawings reach their size limit", () => {
    const budget = new DiagramBudget();
    let bytes = 0;
    let drawnCount = 0;
    for (let index = 0; index < 20; index += 1) {
      const drawn = budget.draw(big(`n${index}x`));
      if (drawn === undefined) break;
      bytes += drawn.svg.length;
      drawnCount += 1;
    }
    expect(drawnCount).toBeGreaterThan(0);
    expect(drawnCount).toBeLessThan(20);
    expect(bytes).toBeLessThanOrEqual(MAX_DIAGRAM_BYTES_PER_PAGE);
  });
});

describe("diagrams in a public page's Markdown", () => {
  it("draws a mermaid block, keeps a broken one as code with a note, and leaves other code alone", () => {
    const html = renderPublicMarkdownBody(
      ["```mermaid\nflowchart LR\n  A[Drawn] --> B\n```", "```mermaid\nflowchart LR\n  A -->\n```", "```mermaid\n```", "```js\nflowchart LR\n```"].join("\n\n"),
    );
    expect(html).toContain('<figure class="pub-diagram"><div class="pub-diagram-scroll" style="--pub-diagram-min:');
    expect(html).toMatch(/<svg[^>]*>.*Drawn.*<\/svg>/);
    expect(html).toContain(
      '<figure class="pub-diagram pub-diagram-failed"><pre><code>flowchart LR\n  A --&gt;</code></pre><figcaption>The diagram could not be drawn.</figcaption></figure>',
    );
    expect(html).toContain("<pre><code></code></pre>");
    expect(html).toContain("<pre><code>flowchart LR</code></pre>");
  });

  it("gives preflight the words in a drawing as well as its source", () => {
    const inspected = inspectPublicMarkdown('Intro\n\n```mermaid\nflowchart LR\n  A["pier#95;usr#95;abc"] --> B\n```');
    const texts = inspected.renderedBlocks.map((block) => block.text);
    expect(texts).toContain("pier_usr_abc");
    expect(texts.some((text) => text.includes("pier#95;usr#95;abc"))).toBe(true);
    expect(inspected.renderedBlocks.find((block) => block.text === "pier_usr_abc")?.line).toBe(3);
  });
});
