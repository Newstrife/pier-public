let region: HTMLElement | undefined;

/**
 * Says `text` to a screen reader through one polite live region kept at the end of `<body>`. Emptied first, then
 * filled on the next frame, so the same words said twice in a row are read twice.
 */
export function announce(text: string): void {
  if (typeof document === "undefined") return;
  if (region === undefined || !region.isConnected) {
    region = document.createElement("div");
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    region.dataset.announcer = "";
    region.className = "sr-only";
    document.body.append(region);
  }
  const target = region;
  target.textContent = "";
  requestAnimationFrame(() => {
    target.textContent = text;
  });
}
