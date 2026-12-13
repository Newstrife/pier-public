import { describe, expect, it } from "vitest";

import { excerptPieces } from "./refExcerpt.ts";

const text = (excerpt: string, ref?: string) =>
  excerptPieces(excerpt, ref)
    .map((piece) => {
      const shown = piece.hit === true ? `{${piece.text}}` : piece.text;
      return piece.code === true ? `[${shown}]` : shown;
    })
    .join("");

describe("a References row's excerpt (T-575)", () => {
  it("shows the line as read, not its Markdown source", () => {
    expect(text("**Done**: updated D-1 and the [manual](https://example.com/manual) as well.")).toBe("Done: updated D-1 and the manual as well.");
    expect(text("- Follow D-1; *don't* paste links, _ever_, or ~~never~~.")).toBe("Follow D-1; don't paste links, ever, or never.");
    expect(text("> Status: decided")).toBe("Status: decided");
    expect(text("5. Start with one line")).toBe("Start with one line");
    expect(text("## Heading")).toBe("Heading");
    expect(text("- [x] done item")).toBe("done item");
    expect(text("![a chart](/api/attachments/1/c.png) and ![](/x.png)")).toBe("a chart and image");
    expect(text("see <https://example.com/a> now")).toBe("see https://example.com/a now");
  });

  it("keeps code spans as code and drops a backtick the cut left alone", () => {
    expect(text('Pushed `4c1a4c14`; use `--question "Is it ok?" --option "Yes"` here.')).toBe('Pushed [4c1a4c14]; use [--question "Is it ok?" --option "Yes"] here.');
    expect(text("…and `--detail=\"$(cat draft.md)\"…")).toBe('…and --detail="$(cat draft.md)"…');
    expect(text("Use ``a ` b`` here")).toBe("Use [a ` b] here");
    expect(text("snake_case and 2*3*4 stay")).toBe("snake_case and 2*3*4 stay");
  });

  it("marks the reference asked about, not a longer one that starts with it", () => {
    expect(text("D-24 and D-241, see D-24:3 or d-24.", "D-24")).toBe("{D-24} and D-241, see D-24:3 or {d-24}.");
    expect(text("In `pier read T-5` and T-5.", "T-5")).toBe("In [pier read T-5] and {T-5}.");
    expect(text("Thread #general:12 and #general:12:3", "#general:12")).toBe("Thread {#general:12} and #general:12:3");
  });

  it("folds runs of white space", () => {
    expect(text("  a\n  b   c ")).toBe("a b c");
  });
});
