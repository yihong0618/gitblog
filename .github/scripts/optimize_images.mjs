// Process rendered posts so raw <img> tags and Markdown images behave alike.
import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const dist = resolve(process.argv[2] ?? "output/dist");
const cache = resolve(process.argv[3] ?? ".cache/post-images");
const require = createRequire(join(dist, "../package.json"));
const { parse, serializeOuter } = require("parse5");
const sharp = require("sharp");
const base = new URL(process.env.BASE_URL ?? "http://localhost/").pathname.replace(/\/$/, "");
const output = join(dist, "post-images");
const hash = data => createHash("sha256").update(data).digest("hex").slice(0, 20);
const redirectOrigins = new Set([
  "https://github-production-user-asset-6210df.s3.amazonaws.com",
  "https://private-user-images.githubusercontent.com",
  "https://user-images.githubusercontent.com",
]);

// Only download public, immutable GitHub attachments, never arbitrary comment URLs.
function attachment(src) {
  if (/^https:\/\/user-images\.githubusercontent\.com\/\d+\/[\w.-]+$/.test(src)) return src;
  return src.match(/^https:\/\/github\.com\/(?:user-attachments|[\w.-]+\/[\w.-]+)\/assets\/(?:\d+\/)?([\da-f-]{36})$/i)?.[1];
}

async function download(src) {
  const signal = AbortSignal.timeout(15000);
  let response = await fetch(src, { signal, redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    const target = new URL(response.headers.get("location"));
    if (!redirectOrigins.has(target.origin)) throw new Error("unexpected redirect");
    response = await fetch(target, { signal, redirect: "error" });
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw new Error("over 20 MiB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function encode(src) {
  const data = await download(src);
  const image = sharp(data, { limitInputPixels: 40_000_000 });
  const meta = await image.metadata();
  // Keep animation and unsupported formats intact.
  if (!["jpeg", "png", "webp"].includes(meta.format) || meta.pages > 1) return null;
  if (meta.format === "png" && data.includes(Buffer.from("acTL"))) return null;

  const { width, height } = meta.autoOrient;
  const variants = [];
  // The article is at most 46rem wide. Keep full resolution for the lightbox.
  const widths = [480, 800, 1472].filter(w => w < width);
  for (const w of [...widths, width]) {
    const bytes = await image.clone().autoOrient().resize(w).webp({ quality: 84 }).toBuffer();
    const file = hash(bytes) + ".webp";
    await writeFile(join(cache, file), bytes);
    variants.push({ width: w, file });
  }
  return { width, height, variants };
}

const sources = new Map();
function collectSource(src) {
  const id = attachment(src);
  if (id) {
    sources.set(id, src);
    return id;
  }
  // Reuse an existing public attachment for signed links quoted in comments.
  // Never fetch the signed URL itself or store it in the cache.
  return src.match(/^https:\/\/private-user-images\.githubusercontent\.com\/\d+\/\d+-([\da-f-]{36})\./i)?.[1];
}

const pages = [];
for (const entry of await readdir(join(dist, "posts"), { withFileTypes: true })) {
  if (!entry.isDirectory() || !entry.name.startsWith("issue-")) continue;
  const path = join(dist, "posts", entry.name, "index.html");
  const html = await readFile(path, "utf8");
  if (!html.includes("<img")) continue;
  const images = [];
  function visit(node, inArticle = false) {
    if (node.tagName === "article" && node.attrs.some(a => a.name === "id" && a.value === "article")) {
      inArticle = true;
    }
    if (inArticle && node.tagName === "img" && node.sourceCodeLocation) {
      const attrs = Object.fromEntries(node.attrs.map(a => [a.name, a.value]));
      const custom = "srcset" in attrs || node.parentNode.tagName === "picture";
      const id = custom ? undefined : collectSource(attrs.src ?? "");
      images.push({ node, attrs, id });
    }
    for (const child of node.childNodes ?? []) visit(child, inArticle);
  }
  visit(parse(html, { sourceCodeLocationInfo: true }));
  if (images.length) pages.push({ path, html, images });
}

await mkdir(cache, { recursive: true });
await mkdir(output, { recursive: true });
const assets = new Map();
let added = 0;
const queue = sources.entries();
async function worker() {
  for (const [id, src] of queue) {
    const manifest = join(cache, hash(id) + ".json");
    let asset;
    try {
      asset = JSON.parse(await readFile(manifest, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      try {
        asset = await encode(src);
      } catch (error) {
        console.warn(`Keeping original image ${src}: ${error.message}`);
        continue;
      }
      await writeFile(manifest, JSON.stringify(asset));
      added++;
    }
    if (!asset) continue;
    for (const { file } of asset.variants) {
      await copyFile(join(cache, file), join(output, file));
    }
    assets.set(id, asset);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

function render({ node, attrs, id }, index) {
  attrs.decoding ??= "async";
  if (index === 0) attrs.fetchpriority ??= "high";
  else attrs.loading ??= "lazy";

  const asset = assets.get(id);
  if (asset) {
    const { width, height, variants } = asset;
    const url = variant => `${base}/post-images/${variant.file}`;
    attrs.src = url(variants.find(v => v.width >= 800) ?? variants.at(-1));
    if (!attrs.width && !attrs.height) attrs.width = String(width);
    if (!attrs.height && /^\d+$/.test(attrs.width)) {
      attrs.height = String(Math.round(Number(attrs.width) * height / width));
    }
    if (variants.length > 1) {
      attrs["data-zoom-src"] = url(variants.at(-1));
      attrs.srcset = variants
        .filter(v => v.width <= 1472)
        .map(v => `${url(v)} ${v.width}w`)
        .join(", ");
      const display = Math.min(Number(attrs.width) || width, 736);
      attrs.sizes = `min(${display}px, 100vw - 2rem)`;
    }
  }
  node.attrs = Object.entries(attrs).map(([name, value]) => ({ name, value }));
  return serializeOuter(node);
}

// Replace only image tags, leaving Astro's scripts and the surrounding markup untouched.
for (const { path, html, images } of pages) {
  let result = html;
  for (let i = images.length - 1; i >= 0; i--) {
    const { startOffset, endOffset } = images[i].node.sourceCodeLocation;
    result = result.slice(0, startOffset) + render(images[i], i) + result.slice(endOffset);
  }
  await writeFile(path, result);
}
console.log(`Localized ${assets.size}/${sources.size} GitHub images across ${pages.length} posts (${added} new cache entries)`);
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, `added=${added}\n`);
}
