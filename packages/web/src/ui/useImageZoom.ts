import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";

import { exceededDragThreshold } from "../messages/imagePreview.ts";
import { FIT, fitImage, moveImage, swipeStep, zoomAt, type Point, type Zoom } from "../messages/imageZoom.ts";

interface Press {
  readonly start: Point;
  readonly onImage: boolean;
  readonly canSwipe: boolean;
  dragged: boolean;
}

const point = (event: PointerEvent<HTMLDivElement>): Point => {
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
};

/** Own gestures only on the image stage. The rest of the dialog keeps native button and scroll handling. */
export function useImageZoom(key: string, step: (delta: -1 | 1) => void, close: () => void) {
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const touches = useRef(new Map<number, Point>());
  const press = useRef<Press | undefined>(undefined);
  const lastTap = useRef<(Point & { time: number }) | undefined>(undefined);
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const [image, setImage] = useState<ReturnType<typeof fitImage>>();

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const img = imgRef.current;
    setZoom(FIT);
    setImage(undefined);
    press.current = undefined;
    lastTap.current = undefined;
    touches.current.clear();
    if (!stage || !img) return;
    const measure = () => {
      if (!img.naturalWidth || !img.naturalHeight || !stage.clientWidth || !stage.clientHeight) return;
      const bounds = fitImage(
        { width: stage.clientWidth, height: stage.clientHeight },
        { width: img.naturalWidth, height: img.naturalHeight },
      );
      setImage(bounds);
      setZoom((current) => zoomAt(bounds, current, current.scale));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    img.addEventListener("load", measure);
    measure();
    return () => {
      img.removeEventListener("load", measure);
      observer.disconnect();
    };
  }, [key]);

  const change = (scale: number, anchor?: Point) => {
    if (image) setZoom((current) => zoomAt(image, current, scale, anchor));
  };
  const toggle = (anchor?: Point) => change(zoom.scale > 1 ? 1 : Math.max(2, image?.actual ?? 1), anchor);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const start = point(event);
    const onImage = event.target === imgRef.current;
    if (touches.current.size === 0) {
      press.current = { start, onImage, canSwipe: zoom.scale === 1 && event.pointerType === "touch", dragged: false };
    } else {
      press.current = undefined;
      lastTap.current = undefined;
    }
    touches.current.set(event.pointerId, start);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = touches.current.get(event.pointerId);
    if (!from || !image) return;
    const to = point(event);
    const first = press.current;
    if (first && !first.dragged) {
      if (!exceededDragThreshold(to.x - first.start.x, to.y - first.start.y)) return;
      first.dragged = true;
      lastTap.current = undefined;
    }
    touches.current.set(event.pointerId, to);
    const other = [...touches.current].find(([id]) => id !== event.pointerId)?.[1];
    setZoom((current) => moveImage(image, current, from, to, other));
  };
  const cancel = (event: PointerEvent<HTMLDivElement>) => {
    if (touches.current.delete(event.pointerId)) press.current = undefined;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!touches.current.delete(event.pointerId)) return;
    const first = press.current;
    press.current = undefined;
    if (!first) return;
    const end = point(event);
    const dx = end.x - first.start.x;
    const dy = end.y - first.start.y;
    if (first.dragged || exceededDragThreshold(dx, dy)) {
      const direction = first.canSwipe && swipeStep(dx, dy);
      if (direction) step(direction);
      return;
    }
    if (!first.onImage) {
      if (event.target === event.currentTarget) close();
      return;
    }
    if (event.pointerType !== "touch") {
      toggle(end);
      return;
    }
    const previous = lastTap.current;
    if (previous && event.timeStamp - previous.time < 350 && Math.hypot(end.x - previous.x, end.y - previous.y) < 32) {
      toggle(end);
      lastTap.current = undefined;
    } else lastTap.current = { ...end, time: event.timeStamp };
  };

  return {
    imgRef,
    stageProps: { ref: stageRef, onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancel, onLostPointerCapture: cancel },
    style: image ? {
      width: image.width, height: image.height,
      transform: `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.scale})`,
    } : undefined,
    percent: image ? Math.round(100 * zoom.scale / image.actual) : undefined,
    fit: zoom.scale === 1,
    max: zoom.scale === image?.max,
    increase: () => change(zoom.scale * 1.5),
    decrease: () => change(zoom.scale / 1.5),
    actual: () => change(zoom.scale === 1 ? image?.actual ?? 1 : 1),
    reset: () => change(1),
  };
}
