// Two-tier ultra-fast CJK-first full-text search engine:
// - Tier 1 (meta, ~15KB gz, preloaded): instant title/tag/heading/excerpt search (< 3ms cold!)
// - Tier 2 (body, ~190KB gz, fetched on first search intent): seamless full-body upgrade.

// Compact tuple format: [issueId, title, date, tags, headings, excerpt]
type MetaTuple = [string, string, string, string[], Array<[string, string]>, string];

interface IndexedDoc {
  u: string;
  t: string;
  tl: string;
  d: string;
  g: string[];
  gl: string[];
  h: Array<[string, string, string]>;
  e: string;
  el: string;
  b: string;
  bl: string;
}

interface SearchHit {
  doc: IndexedDoc;
  score: number;
  snippetHtml: string;
  subHits: Array<{ id: string; text: string }>;
}

const MAX_RESULTS = 30;
let metaPromise: Promise<IndexedDoc[]> | null = null;
let bodyPromise: Promise<void> | null = null;
let bodyLoaded = false;
let cachedMetaUrl = "";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeRegex(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlight(text: string, terms: string[]): string {
  if (!terms.length) return escapeHtml(text);
  const re = new RegExp(`(${terms.map(escapeRegex).join("|")})`, "gi");
  return escapeHtml(text).replace(re, "<mark>$1</mark>");
}

function buildSnippet(text: string, lower: string, terms: string[]): string {
  if (!text) return "";
  let firstPos = -1;
  for (const term of terms) {
    const pos = lower.indexOf(term);
    if (pos !== -1 && (firstPos === -1 || pos < firstPos)) {
      firstPos = pos;
    }
  }
  const radiusBefore = 45;
  const maxLen = 180;
  const start = firstPos > radiusBefore ? firstPos - radiusBefore : 0;
  const end = Math.min(text.length, start + maxLen);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${highlight(text.slice(start, end).trim(), terms)}${suffix}`;
}

function loadMeta(url: string): Promise<IndexedDoc[]> {
  if (metaPromise && cachedMetaUrl === url) return metaPromise;
  cachedMetaUrl = url;
  bodyLoaded = false;
  bodyPromise = null;
  metaPromise = fetch(url)
    .then(res => {
      if (!res.ok) throw new Error(`Failed to fetch search meta: ${res.status}`);
      return res.json() as Promise<MetaTuple[]>;
    })
    .then(rows =>
      rows.map(([id, title, date, tags, headings, excerpt]) => ({
        u: `/posts/issue-${id}/`,
        t: title,
        tl: title.toLowerCase(),
        d: date,
        g: tags,
        gl: tags.map(tag => tag.toLowerCase()),
        h: headings.map(([hid, text]) => [hid, text, text.toLowerCase()]),
        e: excerpt,
        el: excerpt.toLowerCase(),
        b: "",
        bl: "",
      }))
    );
  return metaPromise;
}

function ensureBody(bodyUrl: string, docs: IndexedDoc[], onReady: () => void): void {
  if (bodyLoaded || !bodyUrl) return;
  if (!bodyPromise) {
    bodyPromise = fetch(bodyUrl)
      .then(res => {
        if (!res.ok) throw new Error(`Failed to fetch search body: ${res.status}`);
        return res.json() as Promise<string[]>;
      })
      .then(bodies => {
        for (let i = 0; i < docs.length && i < bodies.length; i++) {
          const b = bodies[i] ?? "";
          docs[i].b = b;
          docs[i].bl = b.toLowerCase();
        }
        bodyLoaded = true;
      })
      .catch(() => {
        bodyPromise = null;
      });
  }
  void bodyPromise.then(() => {
    if (bodyLoaded) onReady();
  });
}

function queryDocs(docs: IndexedDoc[], rawQuery: string): SearchHit[] {
  const terms = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (terms.length === 0) return [];

  const fullQuery = terms.join(" ");
  const hits: SearchHit[] = [];

  for (const doc of docs) {
    let score = 0;
    let matchedAll = true;
    const subHits: Array<{ id: string; text: string }> = [];
    const text = doc.b || doc.e;
    const lower = doc.bl || doc.el;

    for (const term of terms) {
      let termMatched = false;

      if (doc.tl === term) {
        score += 120;
        termMatched = true;
      } else if (doc.tl.includes(term)) {
        score += 60;
        termMatched = true;
      }

      for (const tag of doc.gl) {
        if (tag === term) {
          score += 45;
          termMatched = true;
        } else if (tag.includes(term)) {
          score += 25;
          termMatched = true;
        }
      }

      for (const [id, hText, hLower] of doc.h) {
        if (hLower.includes(term)) {
          score += 22;
          termMatched = true;
          if (subHits.length < 3 && !subHits.some(s => s.id === id)) {
            subHits.push({ id, text: hText });
          }
        }
      }

      const bodyIdx = lower.indexOf(term);
      if (bodyIdx !== -1) {
        termMatched = true;
        let count = 1;
        let searchFrom = bodyIdx + term.length;
        while (count < 6) {
          const next = lower.indexOf(term, searchFrom);
          if (next === -1) break;
          count += 1;
          searchFrom = next + term.length;
        }
        score += 10 + count * 3 + Math.max(0, 8 - Math.floor(bodyIdx / 250));
      }

      if (!termMatched) {
        matchedAll = false;
        break;
      }
    }

    if (!matchedAll) continue;
    if (terms.length > 1 && doc.tl.includes(fullQuery)) score += 40;
    if (terms.length > 1 && lower.includes(fullQuery)) score += 15;

    hits.push({
      doc,
      score,
      snippetHtml: buildSnippet(text, lower, terms),
      subHits,
    });
  }

  hits.sort((a, b) => b.score - a.score || b.doc.d.localeCompare(a.doc.d));
  return hits;
}

function initSearch(): void {
  const root = document.querySelector<HTMLElement>("#search-app");
  if (!root || root.dataset.initialized === "1") return;
  root.dataset.initialized = "1";

  const metaUrl =
    root.dataset.searchMeta || document.documentElement.dataset.searchMeta || "";
  const bodyUrl =
    root.dataset.searchBody || document.documentElement.dataset.searchBody || "";
  const backPath = root.dataset.backurl || location.pathname;
  const input = root.querySelector<HTMLInputElement>("#search-input");
  const clearBtn = root.querySelector<HTMLButtonElement>("#search-clear");
  const statusEl = root.querySelector<HTMLElement>("#search-status");
  const listEl = root.querySelector<HTMLUListElement>("#search-results");
  if (!input || !statusEl || !listEl) return;

  let docs: IndexedDoc[] | null = null;
  let activeIdx = -1;

  function saveQuery(term: string) {
    const url = new URL(location.href);
    if (term) url.searchParams.set("q", term);
    else url.searchParams.delete("q");
    history.replaceState(history.state, "", url);
    sessionStorage.setItem("backUrl", backPath + url.search);
  }

  function updateClearVisibility() {
    clearBtn?.classList.toggle("hidden", input!.value.length === 0);
  }

  function setActive(nextIdx: number) {
    const links = listEl!.querySelectorAll<HTMLAnchorElement>(".search-result-link");
    if (!links.length) {
      activeIdx = -1;
      return;
    }
    activeIdx = ((nextIdx % links.length) + links.length) % links.length;
    links.forEach((el, i) => {
      el.classList.toggle("is-active", i === activeIdx);
      if (i === activeIdx) el.scrollIntoView({ block: "nearest" });
    });
  }

  function renderResults(term: string) {
    const trimmed = term.trim();
    updateClearVisibility();
    saveQuery(trimmed);
    activeIdx = -1;

    if (!trimmed) {
      statusEl!.textContent = "";
      listEl!.innerHTML = "";
      return;
    }

    if (!docs) {
      statusEl!.textContent = "Loading search index…";
      return;
    }

    // Trigger full-body upgrade in parallel on first query.
    if (!bodyLoaded && bodyUrl) {
      ensureBody(bodyUrl, docs, () => {
        if (input!.value.trim() === trimmed) renderResults(trimmed);
      });
    }

    const t0 = performance.now();
    const hits = queryDocs(docs, trimmed);
    const elapsed = (performance.now() - t0).toFixed(1);
    const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);

    if (hits.length === 0) {
      statusEl!.textContent = bodyLoaded
        ? `No results for "${trimmed}"`
        : "Searching full text…";
      listEl!.innerHTML = "";
      return;
    }

    const shown = hits.slice(0, MAX_RESULTS);
    statusEl!.textContent =
      hits.length > shown.length
        ? `Showing top ${shown.length} of ${hits.length} results (${elapsed} ms)`
        : `${hits.length} result${hits.length === 1 ? "" : "s"} (${elapsed} ms)`;

    listEl!.innerHTML = shown
      .map(({ doc, snippetHtml, subHits }) => {
        const titleHtml = highlight(doc.t, terms);
        const tagsHtml = doc.g.length
          ? `<span class="search-result-tags">${doc.g
              .map(tag => `<span class="search-tag">#${escapeHtml(tag)}</span>`)
              .join("")}</span>`
          : "";
        const subHtml = subHits.length
          ? `<ul class="search-subresults">${subHits
              .map(
                sub =>
                  `<li><a href="${escapeHtml(doc.u)}#${escapeHtml(sub.id)}">${highlight(sub.text, terms)}</a></li>`
              )
              .join("")}</ul>`
          : "";
        return `<li class="search-result-item">
          <a class="search-result-link" href="${escapeHtml(doc.u)}">${titleHtml}</a>
          <div class="search-result-meta">
            ${doc.d ? `<time datetime="${escapeHtml(doc.d)}">${escapeHtml(doc.d)}</time>` : ""}
            ${tagsHtml}
          </div>
          ${snippetHtml ? `<p class="search-result-excerpt">${snippetHtml}</p>` : ""}
          ${subHtml}
        </li>`;
      })
      .join("");
  }

  if (metaUrl) {
    loadMeta(metaUrl)
      .then(loaded => {
        docs = loaded;
        if (input.value.trim()) renderResults(input.value);
      })
      .catch(() => {
        statusEl.textContent = "Search index unavailable.";
      });
  }

  input.addEventListener("input", () => renderResults(input.value));
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      input.value = "";
      renderResults("");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(activeIdx + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(activeIdx - 1);
    } else if (event.key === "Enter" && activeIdx >= 0) {
      const active = listEl.querySelectorAll<HTMLAnchorElement>(".search-result-link")[activeIdx];
      if (active) {
        event.preventDefault();
        active.click();
      }
    }
  });

  clearBtn?.addEventListener("click", () => {
    input.value = "";
    renderResults("");
    input.focus();
  });

  if (
    document.activeElement === document.body &&
    matchMedia("(pointer: fine)").matches
  ) {
    input.focus({ preventScroll: true });
  }

  const initialQuery = new URL(location.href).searchParams.get("q");
  if (initialQuery) {
    input.value = initialQuery;
    renderResults(initialQuery);
  } else {
    updateClearVisibility();
  }
}

document.addEventListener("astro:page-load", initSearch);
initSearch();
