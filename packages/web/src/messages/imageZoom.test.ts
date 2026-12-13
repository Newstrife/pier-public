import { describe, expect, it } from "vitest";
import { FIT, fitImage, moveImage, swipeStep, zoomAt } from "./imageZoom.ts";

describe("image zoom and pan", () => {
  const image = fitImage({ width: 500, height: 600 }, { width: 2000, height: 1000 });
  it("fits a wide image without stretching small images and reports the actual-size scale", () => {
    expect(image).toMatchObject({ width: 500, height: 250, actual: 4 });
    expect(fitImage(image.stage, { width: 100, height: 80 }).actual).toBe(1);
    expect(zoomAt(image, FIT, 2, { x: 100, y: 80 })).toEqual({ scale: 2, x: -100, y: 0 });
    expect(zoomAt(image, FIT, 100).scale).toBe(image.max);
  });
  it("anchors a pinch, clamps a subsequent drag to the edges and resets at fit", () => {
    const pinched = moveImage(image, FIT, { x: 100, y: 0 }, { x: 300, y: 0 }, { x: -100, y: 0 });
    expect(pinched).toEqual({ scale: 2, x: 100, y: 0 });
    const dragged = moveImage(image, pinched, { x: 0, y: 0 }, { x: 500, y: 200 });
    expect(dragged).toEqual({ scale: 2, x: 250, y: 0 });
    expect(zoomAt(image, dragged, 0.5)).toBe(FIT);
  });
  it("only navigates on a distinctly horizontal swipe", () => {
    expect(swipeStep(120, 17)).toBe(-1);
    expect(swipeStep(-80, 30)).toBe(1);
    expect(swipeStep(34, 3)).toBe(0);
    expect(swipeStep(-70, 80)).toBe(0);
  });
});
