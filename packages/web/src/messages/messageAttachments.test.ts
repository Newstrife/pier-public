import { describe, expect, it } from "vitest";
import { groupMessageAttachments } from "./messageAttachments.ts";

const path = "/api/attachments/11111111-2222-4333-b444-555555555555/";
const image = (src = path + "test.png") => ({ type: "element", tagName: "img", properties: { src } });
const text = (value: string) => ({ type: "text", value });
const br = { type: "element", tagName: "br" };
const file = () => ({ type: "element", tagName: "a", properties: { href: path + "test.md" }, children: [text("test.md")] });
const arrange = (...children: Parameters<ReturnType<typeof groupMessageAttachments>>[0]["children"][number]["children"]) => {
  const p = { type: "element", tagName: "p", children };
  groupMessageAttachments()({ children: [p] });
  return p.children;
};

describe("message attachment rows", () => {
  it("preserves caption boundaries, order and the exact image nodes the gallery indexed", () => {
    const [a, b, c, d] = [image(), image(), image(), image()] as const;
    const rows = arrange(text("Before"), br, text("\n"), a, br, b, br, text("After"), br, c, d, br, file());
    expect(rows.map((n) => n.tagName ?? n.value)).toEqual(["Before", "span", "After", "span", "a"]);
    expect(rows[1]?.children?.[1]).toBe(b);
    expect(rows[3]?.children?.[0]).toBe(c);
    expect(rows[4]?.properties?.dataFileCard).toBe(true);
  });
  it("avoids a lonely last image when grouping four or seven screenshots", () => {
    expect(arrange(...Array.from({ length: 7 }, () => image())).map((n) => n.children?.length)).toEqual([3, 2, 2]);
  });
  it("combines standalone image paragraphs until the next caption", () => {
    const paragraph = (part: ReturnType<typeof image> | ReturnType<typeof text>) =>
      ({ type: "element", tagName: "p", children: [part] });
    const root: Parameters<ReturnType<typeof groupMessageAttachments>>[0] = {
      children: [paragraph(image()), paragraph(image()), paragraph(text("Details")), paragraph(image())],
    };
    groupMessageAttachments()(root);
    expect(root.children.map((node) => node.children[0]?.children?.length)).toEqual([2, undefined, 1]);
  });
  it("leaves prose, external images and links around images alone", () => {
    const inline = [text("See "), file(), text(" and "), image(), br, image("https://example.org/x.png"), br,
      { ...file(), children: [image()] }];
    expect(arrange(...inline)).toEqual(inline);
    expect(inline[1]).toEqual(file());
  });
});
