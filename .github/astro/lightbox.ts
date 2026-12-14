// Lazy-loaded accessible image lightbox. Imported dynamically only when a
// reader clicks or activates an image inside an article.
let closeActive: (() => void) | null = null;
let swapBound = false;

export function openLightbox(
  src: string,
  alt: string,
  trigger?: HTMLElement | null
): void {
  if (closeActive) return;

  if (!swapBound) {
    swapBound = true;
    document.addEventListener("astro:before-swap", () => closeActive?.());
  }

  const prefersReducedMotion = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const lastFocused = (trigger ?? document.activeElement) as HTMLElement | null;

  const overlay = document.createElement("div");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute(
    "aria-label",
    alt ? `Image preview: ${alt}` : "Image preview"
  );
  overlay.className =
    "fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/70 backdrop-blur-sm opacity-0 transition-opacity duration-200 motion-reduce:transition-none";

  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", "Close image preview");
  closeButton.className =
    "absolute end-4 top-4 z-1 flex size-11 items-center justify-center rounded bg-black/50 text-3xl leading-none text-white";
  closeButton.innerHTML = "&#10005;";

  const image = document.createElement("img");
  image.src = src;
  image.alt = "";

  // Show the already loaded preview while the full-size local image decodes.
  const fullSrc = trigger?.dataset.zoomSrc;
  if (fullSrc && new URL(fullSrc, document.baseURI).href !== image.src) {
    const full = new Image();
    full.src = fullSrc;
    full.decode().then(() => {
      if (image.isConnected) image.src = full.src;
    }).catch(() => {}); // Keep the preview if the larger image is unavailable.
  }

  image.className =
    "max-h-[90dvh] max-w-[90dvw] cursor-default object-contain transition-transform duration-100 ease-out motion-reduce:transition-none data-[zoom=drag]:cursor-grabbing data-[zoom=drag]:transition-none data-[zoom=in]:cursor-grab";

  overlay.append(closeButton, image);

  let currentScale = 1;
  let translateX = 0;
  let translateY = 0;
  let initialDist = 0;
  let initialScale = 1;
  let panStartX = 0;
  let panStartY = 0;
  let panStartTranslateX = 0;
  let panStartTranslateY = 0;
  let lastTapTime = 0;

  function applyTransform() {
    image.style.transform = `scale(${currentScale}) translate(${translateX}px, ${translateY}px)`;
    overlay.classList.toggle("cursor-zoom-out", currentScale <= 1);
  }

  function resetTransform() {
    currentScale = 1;
    translateX = 0;
    translateY = 0;
    image.style.transform = "";
    image.removeAttribute("data-zoom");
    overlay.classList.add("cursor-zoom-out");
  }

  function clampTranslate() {
    const maxX = Math.max(
      0,
      (image.clientWidth - overlay.clientWidth / currentScale) / 2
    );
    const maxY = Math.max(
      0,
      (image.clientHeight - overlay.clientHeight / currentScale) / 2
    );
    translateX = Math.min(maxX, Math.max(-maxX, translateX));
    translateY = Math.min(maxY, Math.max(-maxY, translateY));
  }

  overlay.addEventListener("click", e => {
    if (e.target === overlay && currentScale <= 1) close();
  });

  overlay.addEventListener(
    "touchstart",
    e => {
      const t = e.touches;
      if (t.length === 2) {
        image.setAttribute("data-zoom", "drag");
        initialDist = Math.hypot(
          t[1].clientX - t[0].clientX,
          t[1].clientY - t[0].clientY
        );
        initialScale = currentScale;
      } else if (t.length === 1) {
        const now = Date.now();
        if (now - lastTapTime < 300) {
          e.preventDefault();
          if (currentScale > 1) {
            resetTransform();
          } else {
            currentScale = 2;
            translateX = 0;
            translateY = 0;
            applyTransform();
            image.setAttribute("data-zoom", "in");
          }
          lastTapTime = 0;
          panStartX = t[0].clientX;
          panStartY = t[0].clientY;
          panStartTranslateX = translateX;
          panStartTranslateY = translateY;
        } else {
          lastTapTime = now;
          if (currentScale > 1) {
            image.setAttribute("data-zoom", "drag");
            panStartX = t[0].clientX;
            panStartY = t[0].clientY;
            panStartTranslateX = translateX;
            panStartTranslateY = translateY;
          }
        }
      }
    },
    { passive: false }
  );

  overlay.addEventListener(
    "touchmove",
    e => {
      const t = e.touches;
      if (t.length === 2) {
        e.preventDefault();
        const dist = Math.hypot(
          t[1].clientX - t[0].clientX,
          t[1].clientY - t[0].clientY
        );
        const oldScale = currentScale;
        currentScale = Math.min(
          4,
          Math.max(1, initialScale * (dist / initialDist))
        );
        const midX = (t[0].clientX + t[1].clientX) / 2;
        const midY = (t[0].clientY + t[1].clientY) / 2;
        const ox = overlay.clientWidth / 2;
        const oy = overlay.clientHeight / 2;
        translateX =
          (midX - ox) * (1 / currentScale - 1 / oldScale) + translateX;
        translateY =
          (midY - oy) * (1 / currentScale - 1 / oldScale) + translateY;
        clampTranslate();
        applyTransform();
      } else if (t.length === 1) {
        if (currentScale > 1) {
          e.preventDefault();
          image.setAttribute("data-zoom", "drag");
          translateX =
            panStartTranslateX + (t[0].clientX - panStartX) / currentScale;
          translateY =
            panStartTranslateY + (t[0].clientY - panStartY) / currentScale;
          clampTranslate();
          applyTransform();
        } else {
          e.preventDefault();
        }
      }
    },
    { passive: false }
  );

  const onTouchEnd = (e: TouchEvent) => {
    if (e.touches.length === 0) {
      if (currentScale > 1) image.setAttribute("data-zoom", "in");
      else image.removeAttribute("data-zoom");
      if (currentScale <= 1.05) resetTransform();
    }
  };
  overlay.addEventListener("touchend", onTouchEnd);
  overlay.addEventListener("touchcancel", onTouchEnd);

  overlay.addEventListener(
    "wheel",
    e => {
      e.preventDefault();
      const oldScale = currentScale;
      const delta = -e.deltaY * 0.001;
      currentScale = Math.min(4, Math.max(1, currentScale * (1 + delta)));
      if (currentScale <= 1.05) {
        resetTransform();
      } else {
        image.setAttribute("data-zoom", "in");
        const ox = overlay.clientWidth / 2;
        const oy = overlay.clientHeight / 2;
        translateX =
          (e.clientX - ox) * (1 / currentScale - 1 / oldScale) + translateX;
        translateY =
          (e.clientY - oy) * (1 / currentScale - 1 / oldScale) + translateY;
        clampTranslate();
        applyTransform();
      }
    },
    { passive: false }
  );

  let isMouseDown = false;
  let mouseStartX = 0;
  let mouseStartY = 0;

  overlay.addEventListener("mousedown", e => {
    if (e.button !== 0 || currentScale <= 1) return;
    if ((e.target as Element).closest("button")) return;
    isMouseDown = true;
    mouseStartX = e.clientX;
    mouseStartY = e.clientY;
    panStartTranslateX = translateX;
    panStartTranslateY = translateY;
    image.setAttribute("data-zoom", "drag");
    e.preventDefault();
  });

  function onMouseMove(e: MouseEvent) {
    if (!isMouseDown) return;
    translateX =
      panStartTranslateX + (e.clientX - mouseStartX) / currentScale;
    translateY =
      panStartTranslateY + (e.clientY - mouseStartY) / currentScale;
    clampTranslate();
    applyTransform();
  }

  function onMouseUp() {
    if (!isMouseDown) return;
    isMouseDown = false;
    if (currentScale > 1) image.setAttribute("data-zoom", "in");
    else image.removeAttribute("data-zoom");
  }

  function trapFocus(e: KeyboardEvent) {
    const focusables = overlay.querySelectorAll<HTMLElement>(
      'a[href], button, [tabindex]:not([tabindex="-1"])'
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") close();
    else if (e.key === "Tab") trapFocus(e);
  }

  function close() {
    if (!closeActive) return;
    closeActive = null;
    overlay.classList.add("pointer-events-none");
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
    document.documentElement.style.overflow = "";
    lastFocused?.focus();

    if (prefersReducedMotion()) {
      overlay.remove();
      return;
    }
    const remove = () => overlay.remove();
    overlay.addEventListener("transitionend", remove, { once: true });
    setTimeout(remove, 250);
    overlay.classList.remove("opacity-100");
  }

  closeActive = close;
  closeButton.addEventListener("click", close);
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp);
  document.addEventListener("keydown", onKeyDown);

  document.body.appendChild(overlay);
  document.documentElement.style.overflow = "hidden";
  requestAnimationFrame(() => overlay.classList.add("opacity-100"));
  closeButton.focus();
}
