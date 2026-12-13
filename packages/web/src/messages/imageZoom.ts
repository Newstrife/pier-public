/** Points are measured from the center of the viewing area. Scale is relative to the fitted image. */
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Zoom extends Point {
  readonly scale: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

export const FIT: Zoom = { scale: 1, x: 0, y: 0 };

export function fitImage(stage: Size, natural: Size) {
  const ratio = Math.min(1, stage.width / natural.width, stage.height / natural.height);
  const actual = 1 / ratio;
  return {
    width: natural.width * ratio,
    height: natural.height * ratio,
    actual,
    max: Math.max(4, actual * 2),
    stage,
  };
}

export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  return Math.abs(dx) >= Math.max(48, Math.abs(dy) * 1.5) ? (dx < 0 ? 1 : -1) : 0;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

const clamp = (value: number, limit: number) => limit > 0 ? Math.max(-limit, Math.min(value, limit)) : 0;

/** Keep the same image pixel under the gesture as its center moves. At an edge, stop rather than expose empty space. */
export function zoomAt(
  image: ReturnType<typeof fitImage>,
  current: Zoom,
  requested: number,
  from: Point = FIT,
  to: Point = from,
): Zoom {
  const scale = Math.max(1, Math.min(image.max, requested));
  if (scale === 1) return FIT;
  const factor = scale / current.scale;
  return {
    scale,
    x: clamp(to.x + (current.x - from.x) * factor, (image.width * scale - image.stage.width) / 2),
    y: clamp(to.y + (current.y - from.y) * factor, (image.height * scale - image.stage.height) / 2),
  };
}

export function moveImage(image: ReturnType<typeof fitImage>, zoom: Zoom, from: Point, to: Point, other?: Point): Zoom {
  if (!other) return zoomAt(image, zoom, zoom.scale, from, to);
  const scale = zoom.scale * distance(to, other) / Math.max(1, distance(from, other));
  return zoomAt(image, zoom, scale, center(from, other), center(to, other));
}
