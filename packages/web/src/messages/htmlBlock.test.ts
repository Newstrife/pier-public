import { describe, expect, it } from "vitest";

import type { MarkdownNode } from "./diagram.ts";
import { HTML_FRAME_POLICY, htmlBlockSource, htmlFrameDocument } from "./htmlBlock.ts";

const code = (language: string, source: string): MarkdownNode => ({
  type: "element",
  tagName: "code",
  properties: { className: [`language-${language}`] },
  children: [{ type: "text", value: source }],
});
const pre = (...children: MarkdownNode[]): MarkdownNode => ({ type: "element", tagName: "pre", children });

describe("which blocks of code are HTML blocks", () => {
  it("a block marked html is, with what was written in it", () => {
    expect(htmlBlockSource(pre(code("html", "<p>Hi</p>\n")))).toBe("<p>Hi</p>\n");
  });

  it("another language, an empty block or anything else is not", () => {
    expect(htmlBlockSource(pre(code("xml", "<p>Hi</p>")))).toBeUndefined();
    expect(htmlBlockSource(pre(code("html", "  \n")))).toBeUndefined();
    expect(htmlBlockSource(pre())).toBeUndefined();
    expect(htmlBlockSource(undefined)).toBeUndefined();
  });
});

describe("the frame's document", () => {
  it("states its own policy before anything of the writer's, and loads nothing by address", () => {
    const page = htmlFrameDocument({ start: "<html>", head: "<style>p{}</style>", body: "<body><p>writer</p></body>" });
    const policy = page.indexOf(`<meta http-equiv="Content-Security-Policy" content="${HTML_FRAME_POLICY}">`);
    expect(policy).toBeGreaterThan(0);
    expect(policy).toBeLessThan(page.indexOf("<p>writer</p>"));
    expect(policy).toBeLessThan(page.indexOf("<style>p{}</style>"));
    expect(page.indexOf("<style>p{}</style>")).toBeLessThan(page.indexOf("</head><body><p>writer</p></body></html>"));
    const directives = new Map(HTML_FRAME_POLICY.split("; ").map((directive) => [directive.split(" ")[0], directive.split(" ").slice(1)]));
    expect(directives.get("default-src")).toEqual(["'none'"]);
    // Pictures only as data:, styles only as written; no fonts, no scripts, no frames from anywhere.
    expect(directives.get("img-src")).toEqual(["data:"]);
    expect(directives.get("style-src")).toEqual(["'unsafe-inline'"]);
    for (const name of ["font-src", "script-src", "frame-src", "connect-src", "media-src"]) expect(directives.has(name)).toBe(false);
  });
});
