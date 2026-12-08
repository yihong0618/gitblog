// @ts-expect-error Pagefind ships the default UI without TypeScript declarations.
import { PagefindUI } from "@pagefind/default-ui";

function initSearch() {
  const root = document.querySelector<HTMLElement>("#pagefind-search");
  if (!root || root.querySelector("form")) return;
  const bundlePath = root.dataset.bundlePath;
  if (!bundlePath) return;
  const backPath = root.dataset.backurl || location.pathname;

  if (import.meta.env.DEV) {
    const note = document.createElement("p");
    note.textContent = "Build the site once to make the search index available in development.";
    root.append(note);
  }

  function saveQuery(term: string) {
    const url = new URL(location.href);
    if (term) url.searchParams.set("q", term);
    else url.searchParams.delete("q");
    history.replaceState(history.state, "", url);
    sessionStorage.setItem("backUrl", backPath + url.search);
    return term;
  }

  const search = new PagefindUI({
    element: root,
    bundlePath,
    debounceTimeoutMs: 0,
    showImages: false,
    showSubResults: true,
    processTerm: saveQuery,
  });

  const input = root.querySelector<HTMLInputElement>(".pagefind-ui__search-input")!;
  if (document.activeElement === document.body && matchMedia("(pointer: fine)").matches) {
    input.focus({ preventScroll: true });
  }
  input.addEventListener("input", () => {
    if (!input.value) saveQuery("");
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") saveQuery("");
  });
  root.querySelector(".pagefind-ui__search-clear")?.addEventListener("click", () => saveQuery(""));

  const query = new URL(location.href).searchParams.get("q");
  if (query) search.triggerSearch(query);
}

document.addEventListener("astro:page-load", initSearch);
initSearch();
