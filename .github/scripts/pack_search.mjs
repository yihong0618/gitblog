// Pagefind normally fetches an index shard, then one fragment per visible post.
// For a small blog those files fit in one compressed, cacheable download.
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const dist = process.argv[2] ?? "output/dist";
const source = join(dist, "pagefind");
const page = join(dist, "search/index.html");
const html = await readFile(page, "utf8");
if (!html.includes('id="pagefind-search"')) process.exit(0);
const matches = [...html.matchAll(/data-bundle-path="([^"]*\/pagefind\/)"/g)];
if (matches.length !== 1) throw new Error("Expected one Pagefind bundle on the search page");
const originalPath = new URL(matches[0][1], "https://example.org/search/").pathname;
let bundlePath = originalPath;
let bundleDir = source;
const bootstrap = {};
const offsets = {};
const chunks = [];
const entry = JSON.parse(await readFile(join(source, "pagefind-entry.json"), "utf8"));
const wasmFiles = new Set(Object.values(entry.languages).map(index => `wasm.${index.wasm || "unknown"}.pagefind`));
let offset = 0;
let bytes = 0;
for (const name of (await readdir(source, { recursive: true })).sort()) {
  if (!/\.(?:pf_(?:index|fragment|filter|meta)|pagefind)$/.test(name) &&
      name !== "pagefind-entry.json") continue;
  if (name.endsWith(".pagefind") && !wasmFiles.has(name)) continue;
  const file = await readFile(join(source, name));
  bytes += file.length;
  // Large indexes benefit from Pagefind's on-demand downloads.
  if (bytes > 2 * 1024 * 1024) break;
  const data = file[0] === 31 && file[1] === 139 ? gunzipSync(file) : file;
  if (/^(?:fragment|index|filter)\//.test(name)) {
    offsets[name] = [offset, data.length];
    chunks.push(data);
    offset += data.length;
  } else {
    bootstrap[name] = data.toString("base64");
  }
}

// The default UI can start an older search after a newer one while it is
// waiting for initialization. At dispatch time the input is authoritative.
const uiModule = `
export * from "../pagefind.js";
import { search as searchIndex } from "../pagefind.js";
export function search(term, options) {
  const input = document.querySelector("#pagefind-search .pagefind-ui__search-input");
  return searchIndex(input?.value ?? term, options);
}
`;

if (bytes <= 2 * 1024 * 1024) {
  const worker = await readFile(join(source, "pagefind-worker.js"), "utf8");
  const runtime = await readFile(join(source, "pagefind.js"));
  const adapter = await readFile(new URL("../astro/search-worker.js", import.meta.url), "utf8");
  const packedWorker = `{
${adapter}
const fetch = createSearchFetch(${JSON.stringify(bootstrap)}, ${JSON.stringify(offsets)});
${worker}
}`;
  const pack = gzipSync(Buffer.concat(chunks), { level: 9 });
  const hash = createHash("sha256").update(runtime).update(packedWorker).update(pack).update(uiModule)
    .digest("hex").slice(0, 16);
  const dir = `pagefind-${hash}`;
  const target = join(dist, dir);
  bundleDir = target;
  // The standard assets also support Pagefind's fallback when workers are disabled.
  await cp(source, target, { recursive: true });
  await writeFile(join(target, "pagefind-worker.js"), packedWorker);
  await writeFile(join(target, "search.bin"), pack);
  bundlePath = originalPath.replace(/pagefind\/$/, dir + "/");
}

await mkdir(join(bundleDir, "ui"), { recursive: true });
await writeFile(join(bundleDir, "ui/pagefind.js"), uiModule);
const uiPath = bundlePath + "ui/";
const engineUrl = bundlePath + "pagefind.js";
const packUrl = bundlePath === originalPath ? null : bundlePath + "search.bin";
// Modulepreloading this tiny launcher on other pages must not start the engine.
const prefetchPack = packUrl ? `
if (typeof Worker !== "undefined" && typeof DecompressionStream !== "undefined") {
  const hint = document.createElement("link");
  hint.rel = "preload";
  hint.as = "fetch";
  hint.crossOrigin = "anonymous";
  hint.fetchPriority = "low";
  hint.href = ${JSON.stringify(packUrl)};
  document.head.append(hint);
}
` : "";
await writeFile(join(source, "warm.js"),
  `${prefetchPack}import(${JSON.stringify(engineUrl)}).then(engine => engine.init()).catch(() => {});\n`);

const warmup = `import { preload } from ${JSON.stringify(engineUrl)};
const term = new URL(location.href).searchParams.get("q");
preload(term || "").catch(() => {});
`;
const packHint = packUrl ? `<link rel="preload" as="fetch" href="${packUrl}" crossorigin fetchpriority="low">` : "";
const head = `${packHint}<link rel="modulepreload" href="${uiPath}pagefind.js"><script type="module" async>${warmup}</script>`;
await writeFile(page, html.replace(matches[0][0], `data-bundle-path="${uiPath}"`)
  .replace("<head>", "<head>" + head));
