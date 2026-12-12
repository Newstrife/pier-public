import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Markdown } from "./Markdown.tsx";
import { messageTldr } from "./tldrFold.ts";

const BODY = Array.from({ length: 40 }, (_, n) => `- detail ${n + 1}`).join("\n");

const foldedTldr = (text: string) => messageTldr(text)?.preview;
const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, tldr: messageTldr(text) !== undefined }));

describe("messageTldr", () => {
  it("recognizes short and ordinary summaries, leaving quotes and messages without one alone", () => {
    expect(messageTldr("TL;DR: short.")).toBeDefined();
    expect(messageTldr(`TL;DR：已合并。\n${"字".repeat(500)}`)).toEqual({});
    expect(messageTldr(`No summary.\n\n${BODY}`)).toBeUndefined();
    expect(messageTldr(`> TL;DR: someone else's.\n\n${BODY}`)).toBeUndefined();
  });

  it("folds only above 4,000 columns or 40 non-blank lines, with something left to open", () => {
    const summary = "TL;DR: OK.";
    const wide = `${summary}\n${"字".repeat(1_995)}`;
    expect(foldedTldr(wide)).toBeUndefined();
    expect(foldedTldr(wide + "a")).toBe(summary);
    expect(foldedTldr(summary + "a".repeat(4_000))).toBeUndefined();
    const tall = summary + "\n  \nx".repeat(39);
    expect(foldedTldr(tall)).toBeUndefined();
    expect(foldedTldr(tall + "\nx")).toBe(summary);
  });

  it("highlights just the opening line in place, keeping references in it and in the body", () => {
    const html = render("**TL;DR:** read [this][pr].\nSee [details][pr].\n\n[pr]: https://example.com/change");
    expect(html).toMatch(/<b><strong>TL;DR:<\/strong> read <a [^>]+>this<\/a>\.<\/b><br\/>/);
    expect(html.match(/href="https:\/\/example.com\/change"/g)).toHaveLength(2);
    expect(render("## TLDR: done\n\nBody.")).toContain("<h2><b>TLDR: done</b></h2>");
    expect(render("> TL;DR: quoted.")).not.toContain("<b>");
  });

  it("keeps Markdown spanning lines inside the highlight and leaves the rest of a list intact", () => {
    const html = render("- TL;DR: **keep\n  reading** here.\n  Body.\n- Next.");
    expect(html).toMatch(/<li><b>TL;DR: <strong>keep<br\/>\s*reading<\/strong> here\.<\/b><br\/>/);
    expect(html).toContain("<li>Next.</li>");
  });

  it("carries the TL;DR on to the line where Markdown opened on it closes, so no mark is left open", () => {
    const folded = foldedTldr(`TL;DR: the deploy **failed on\na missing migration**; please approve PR 81.\nNext line.\n\n${BODY}`);
    expect(folded).toBe("TL;DR: the deploy **failed on\na missing migration**; please approve PR 81.");
    const html = render(folded ?? "");
    expect(html).toContain("please approve");
    expect(html).not.toContain("**");

    const code = foldedTldr(`- TL;DR: run \`pier task\nanswer\` and \`pier wake\`\n  then wait.\n- detail\n\n${BODY}`);
    expect(code).toBe("- TL;DR: run `pier task\nanswer` and `pier wake`");
  });

  it("folds lines written one under another, which make one paragraph, to the TL;DR line alone", () => {
    expect(foldedTldr(`TL;DR: the deploy failed; approve PR 81.\nSource: T-403.\nWhere: tldrFold.ts.\n\n${BODY}`))
      .toBe("TL;DR: the deploy failed; approve PR 81.");
    expect(foldedTldr(`**TL;DR:** merged.\n**Next:** nothing.\n\n${BODY}`)).toBe("**TL;DR:** merged.");
  });

  it("keeps the message's link definitions, so a reference link in the TL;DR line stays a link", () => {
    const text = `TL;DR: please approve [the change][pr].\n\n${BODY}\n\n[pr]: https://example.com/change\n  [ci]: https://example.com/ci "CI"`;
    const folded = foldedTldr(text);

    expect(folded).toBe('TL;DR: please approve [the change][pr].\n\n[pr]: https://example.com/change\n[ci]: https://example.com/ci "CI"');
    const html = render(folded ?? "");
    expect(html).toMatch(/<a href="https:\/\/example\.com\/change"[^>]*>the change<\/a>/);
    expect(html).not.toContain("detail");
  });

  it("leaves out a definition shown in a code block, which defines nothing", () => {
    const text = `TL;DR: approve [the change][pr].\n\n\`\`\`md\n[pr]: https://example.com/example\n\`\`\`\n\n${BODY}\n\n[pr]: https://example.com/change`;
    const folded = foldedTldr(text);

    expect(folded).toBe("TL;DR: approve [the change][pr].\n\n[pr]: https://example.com/change");
    expect(render(folded ?? "")).toContain('href="https://example.com/change"');
  });
});
