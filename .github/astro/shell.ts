// Consolidated site shell runtime (cached once across all 366 pages).
// Replaces duplicated inline module scripts from Header, theme, Main, index,
// BackButton, BackToTopButton, and BodyEnd.
import {
  navigate,
  TransitionBeforePreparationEvent,
} from "astro:transitions/client";

const THEME_KEY = "theme";
const LIGHT = "light";
const DARK = "dark";

function getPreferredTheme(): string {
  const stored = localStorage.getItem(THEME_KEY);
  if (stored) return stored;
  return matchMedia("(prefers-color-scheme: dark)").matches ? DARK : LIGHT;
}

let themeValue: string =
  (window as unknown as { __theme?: { value: string } }).__theme?.value ??
  getPreferredTheme();

function reflectTheme(): void {
  const root = document.firstElementChild;
  root?.setAttribute("data-theme", themeValue);
  root?.classList.toggle("dark", themeValue === DARK);
  document.getElementById("theme-btn")?.setAttribute("aria-label", themeValue);
  const bg = themeValue === DARK ? "#212737" : "#fdfdfd";
  document
    .querySelector("meta[name='theme-color']")
    ?.setAttribute("content", bg);
}

function persistTheme(): void {
  localStorage.setItem(THEME_KEY, themeValue);
  reflectTheme();
}

function bindHeaderAndTheme(): void {
  reflectTheme();

  const themeBtn = document.getElementById("theme-btn");
  if (themeBtn && !themeBtn.dataset.bound) {
    themeBtn.dataset.bound = "1";
    themeBtn.addEventListener("click", () => {
      themeValue = themeValue === LIGHT ? DARK : LIGHT;
      persistTheme();
    });
  }

  const menuBtn = document.getElementById("menu-btn") as HTMLButtonElement | null;
  const menuItems = document.getElementById("menu-items");
  const menuIcon = document.getElementById("menu-icon");
  const closeIcon = document.getElementById("close-icon");
  if (menuBtn && menuItems && menuIcon && closeIcon && !menuBtn.dataset.bound) {
    menuBtn.dataset.bound = "1";
    const openLabel = menuBtn.dataset.labelOpen ?? "Open menu";
    const closeLabel = menuBtn.dataset.labelClose ?? "Close menu";
    menuBtn.addEventListener("click", () => {
      const open = menuBtn.getAttribute("aria-expanded") === "true";
      menuBtn.setAttribute("aria-expanded", open ? "false" : "true");
      menuBtn.setAttribute("aria-label", open ? openLabel : closeLabel);
      menuItems.classList.toggle("hidden");
      menuItems.classList.toggle("grid");
      menuIcon.classList.toggle("hidden");
      closeIcon.classList.toggle("hidden");
    });
  }

  const skipLink = document.getElementById("skip-to-content");
  if (skipLink && !skipLink.dataset.bound) {
    skipLink.dataset.bound = "1";
    skipLink.addEventListener("click", e => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) {
        return;
      }
      e.preventDefault();
      const target = document.getElementById("main-content");
      if (target) {
        target.setAttribute("tabindex", "-1");
        target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
        target.focus();
        target.scrollIntoView();
      }
    });
  }
}

// Back-to-top FAB on post pages (cached scroll height, zero layout thrash).
let fabCleanup: (() => void) | undefined;
function initPostFab(): void {
  fabCleanup?.();
  fabCleanup = undefined;

  const fab = document.getElementById("post-fab");
  const button = fab?.querySelector<HTMLButtonElement>("button");
  const progress = fab?.querySelector<HTMLElement>(".post-fab-progress");
  if (!fab || !button || !progress) return;

  const root = document.documentElement;
  const onClick = () => scrollTo({ top: 0, behavior: "smooth" });
  let maxScroll = Math.max(0, root.scrollHeight - root.clientHeight);
  let lastVisible: boolean | null = null;
  let frame = 0;

  const update = () => {
    frame = 0;
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, root.scrollTop / maxScroll)) : 0;
    progress.style.setProperty("--progress", `${(ratio * 100).toFixed(1)}%`);
    const isVisible = ratio > 0.3;
    if (isVisible !== lastVisible) {
      fab.toggleAttribute("data-visible", isVisible);
      lastVisible = isVisible;
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const onResize = () => {
    maxScroll = Math.max(0, root.scrollHeight - root.clientHeight);
    schedule();
  };

  button.addEventListener("click", onClick);
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", onResize, { passive: true });
  update();

  fabCleanup = () => {
    button.removeEventListener("click", onClick);
    removeEventListener("scroll", schedule);
    removeEventListener("resize", onResize);
    cancelAnimationFrame(frame);
  };
}

// Search metadata warmup on hover/focus of the Search nav link.
let searchWarmed = false;
function warmSearchIndex(): void {
  if (searchWarmed) return;
  const metaUrl = document.documentElement.dataset.searchMeta;
  if (!metaUrl) return;
  searchWarmed = true;
  fetch(metaUrl, { priority: "low" } as RequestInit).catch(() => {
    searchWarmed = false;
  });
}

function onSearchIntent(event: Event): void {
  const link =
    event.target instanceof Element &&
    event.target.closest<HTMLAnchorElement>("header a[href]");
  if (!link || link.origin !== location.origin || !/\/search\/?$/.test(link.pathname)) {
    return;
  }
  warmSearchIndex();
}

// Back button URL tracking & scroll-position restoration across View Transitions.
const POSITION_KEY = "postListPosition";
let returningTo: string | undefined;

function syncPageState(): void {
  bindHeaderAndTheme();
  initPostFab();

  const main = document.getElementById("main-content");
  if (main) {
    const backUrl = main.dataset.backurl;
    if (backUrl) {
      sessionStorage.setItem("backUrl", backUrl);
    } else if (main.dataset.layout === "index") {
      sessionStorage.setItem("backUrl", main.dataset.homePath ?? "/");
    }
  }

  const backButton = document.getElementById("back-button") as HTMLAnchorElement | null;
  const savedBack = sessionStorage.getItem("backUrl");
  if (backButton && savedBack) {
    backButton.href = savedBack;
  }

  const list = returningTo;
  returningTo = undefined;
  if (list && list === location.pathname + location.search) {
    const saved = sessionStorage.getItem(POSITION_KEY);
    if (saved) {
      const position = JSON.parse(saved);
      if (position.list === list) {
        const link = Array.from(
          document.querySelectorAll<HTMLAnchorElement>("main a[href]")
        ).find(item => item.href === position.article);
        if (link) {
          link.focus({ preventScroll: true });
          scrollBy({
            top: link.getBoundingClientRect().top - position.offset,
            behavior: "instant",
          });
        }
      }
    }
  }
}

document.addEventListener("astro:before-preparation", event => {
  returningTo = undefined;
  if (!(event instanceof TransitionBeforePreparationEvent)) return;
  const link = event.sourceElement?.closest("a");
  if (!link) return;
  if (link.id === "back-button") {
    returningTo = event.to.pathname + event.to.search;
  } else if (link.closest("main[data-backurl], main[data-home-path]")) {
    sessionStorage.setItem(
      POSITION_KEY,
      JSON.stringify({
        list: event.from.pathname + event.from.search,
        article: link.href,
        offset: link.getBoundingClientRect().top,
      })
    );
  }
});

document.addEventListener("astro:before-swap", event => {
  fabCleanup?.();
  const color = document
    .querySelector("meta[name='theme-color']")
    ?.getAttribute("content");
  if (color) {
    (event as unknown as { newDocument: Document }).newDocument
      .querySelector("meta[name='theme-color']")
      ?.setAttribute("content", color);
  }
});

document.addEventListener("astro:after-swap", bindHeaderAndTheme);
document.addEventListener("astro:page-load", syncPageState);

matchMedia("(prefers-color-scheme: dark)").addEventListener("change", ({ matches }) => {
  themeValue = matches ? DARK : LIGHT;
  persistTheme();
});

if (import.meta.env.PROD) {
  document.addEventListener("pointerover", onSearchIntent, { passive: true });
  document.addEventListener("focusin", onSearchIntent, { passive: true });
  document.addEventListener("pointerdown", onSearchIntent, { passive: true });
}

// Global keyboard shortcut: `/` or Cmd/Ctrl+K jumps straight to Search.
document.addEventListener("keydown", event => {
  const target = event.target as HTMLElement | null;
  const isEditable =
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable);

  const isCmdK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
  const isSlash =
    event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !isEditable;
  if (!isCmdK && !isSlash) return;

  const existingInput = document.getElementById("search-input") as HTMLInputElement | null;
  if (existingInput) {
    event.preventDefault();
    existingInput.focus();
    existingInput.select();
    return;
  }

  const searchLink = document.querySelector<HTMLAnchorElement>(
    'header a[href$="/search/"], header a[href$="/search"]'
  );
  if (!searchLink) return;
  event.preventDefault();
  warmSearchIndex();
  void navigate(searchLink.href);
});

syncPageState();
