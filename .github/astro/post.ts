// Cached, modular post runtime replacing the 17KB inline script previously
// duplicated into every generated post HTML file.
let cleanup: (() => void) | undefined;

function initProgressBarFallback(bar: HTMLElement): () => void {
  // Modern browsers animate the reading progress bar purely on the compositor
  // via CSS `animation-timeline: scroll(root block)` with zero JS cost.
  if (typeof CSS !== "undefined" && CSS.supports("animation-timeline", "scroll()")) {
    return () => {};
  }

  const root = document.documentElement;
  let maxScroll = Math.max(1, root.scrollHeight - root.clientHeight);
  let frame = 0;

  const paint = () => {
    frame = 0;
    const ratio = Math.min(1, Math.max(0, root.scrollTop / maxScroll));
    bar.style.transform = `scaleX(${ratio})`;
  };

  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };

  const onResize = () => {
    maxScroll = Math.max(1, root.scrollHeight - root.clientHeight);
    onScroll();
  };

  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onResize, { passive: true });
  paint();

  return () => {
    removeEventListener("scroll", onScroll);
    removeEventListener("resize", onResize);
    cancelAnimationFrame(frame);
  };
}

function attachCopyButtons(article: HTMLElement): void {
  const codeBlocks = article.querySelectorAll<HTMLPreElement>("pre");
  if (codeBlocks.length === 0) return;

  for (const codeBlock of codeBlocks) {
    if (codeBlock.querySelector(".copy-code")) continue;

    const wrapper = document.createElement("div");
    wrapper.className = "relative";

    const hasFileName = codeBlock.hasAttribute("data-file");
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = `copy-code absolute end-3 ${hasFileName ? "top-(--file-name-offset)" : "-top-3"} rounded bg-muted border border-muted px-2 py-1 text-xs leading-4 text-foreground font-medium`;
    copyButton.textContent = "Copy";

    codeBlock.setAttribute("tabindex", "0");
    codeBlock.parentNode?.insertBefore(wrapper, codeBlock);
    wrapper.append(codeBlock, copyButton);

    copyButton.addEventListener("click", async () => {
      const text = codeBlock.querySelector("code")?.innerText ?? "";
      await navigator.clipboard.writeText(text);
      copyButton.textContent = "Copied";
      setTimeout(() => {
        copyButton.textContent = "Copy";
      }, 700);
    });
  }
}

function initLazyLightbox(article: HTMLElement): () => void {
  if (!article.querySelector("img")) return () => {};

  const triggerFromEvent = (e: Event): HTMLImageElement | null => {
    const img = (e.target as Element | null)?.closest("img");
    if (!img || !article.contains(img) || img.closest("a")) return null;
    return img;
  };

  const activate = (image: HTMLImageElement) => {
    void import("./lightbox").then(({ openLightbox }) => {
      openLightbox(image.currentSrc || image.src, image.alt, image);
    });
  };

  const onClick = (e: MouseEvent) => {
    const img = triggerFromEvent(e);
    if (!img) return;
    e.preventDefault();
    activate(img);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
    const img = triggerFromEvent(e);
    if (!img) return;
    e.preventDefault();
    activate(img);
  };

  article.addEventListener("click", onClick);
  article.addEventListener("keydown", onKeyDown);

  return () => {
    article.removeEventListener("click", onClick);
    article.removeEventListener("keydown", onKeyDown);
  };
}

function initPost(): void {
  cleanup?.();
  cleanup = undefined;

  const article = document.getElementById("article");
  if (!article) return;

  const disposers: Array<() => void> = [];

  const bar = document.getElementById("myBar");
  if (bar) disposers.push(initProgressBarFallback(bar));

  attachCopyButtons(article);
  disposers.push(initLazyLightbox(article));

  cleanup = () => {
    for (const dispose of disposers) dispose();
  };
}

document.addEventListener("astro:page-load", initPost);
document.addEventListener("astro:before-swap", () => cleanup?.());
initPost();
