// Automated post-build verification of static site integrity & performance budgets.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

const dist = process.argv[2] ?? "output/dist";

function assert(cond, msg) {
  if (!cond) throw new Error(`Site verification failed: ${msg}`);
}

// 1. Font budget: only compact woff2 font(s), zero multi-megabyte OTFs in dist/_astro/fonts
const fontsDir = join(dist, "_astro/fonts");
const fontFiles = await readdir(fontsDir);
assert(fontFiles.length >= 1 && fontFiles.length <= 4, `Expected 1-4 font files, found ${fontFiles.length}`);
let totalFontBytes = 0;
for (const f of fontFiles) {
  assert(f.endsWith(".woff2"), `Expected woff2 font only, found ${f}`);
  totalFontBytes += (await stat(join(fontsDir, f))).size;
}
assert(totalFontBytes < 120 * 1024, `Font bundle too large: ${(totalFontBytes / 1024).toFixed(1)} KB`);

// 2. Two-tier search index integrity & budget
const searchDir = join(dist, "search");
const searchFiles = await readdir(searchDir);
const metaFile = searchFiles.find(f => /^meta-[0-9a-f]+\.json$/.test(f));
const bodyFile = searchFiles.find(f => /^body-[0-9a-f]+\.json$/.test(f));
assert(metaFile && bodyFile, `Missing two-tier search index files in ${searchDir}`);
const metaData = JSON.parse(await readFile(join(searchDir, metaFile), "utf8"));
const bodyData = JSON.parse(await readFile(join(searchDir, bodyFile), "utf8"));
assert(Array.isArray(metaData) && metaData.length > 0, "Empty search meta index");
assert(metaData.length === bodyData.length, `Meta/body length mismatch: ${metaData.length} vs ${bodyData.length}`);
const metaBytes = (await stat(join(searchDir, metaFile))).size;
assert(metaBytes < 150 * 1024, `Search meta index too large: ${(metaBytes / 1024).toFixed(1)} KB`);

// 3. Key page HTML budgets & invariants
const homeHtml = await readFile(join(dist, "index.html"), "utf8");
assert(homeHtml.length < 30 * 1024, `Home HTML too large: ${(homeHtml.length / 1024).toFixed(1)} KB`);
assert(!homeHtml.includes("favicon.ico"), "Home HTML still references missing favicon.ico");
assert(homeHtml.includes('rel="preload"') && homeHtml.includes(".woff2"), "Home HTML missing woff2 font preload");
assert((homeHtml.match(/<style\b/g) ?? []).length <= 2, "Home HTML has excessive inline <style> tags");
assert(homeHtml.includes(`data-search-meta="/search/${metaFile}"`), "Home HTML missing search meta warmup attribute");

const archivesHtml = await readFile(join(dist, "archives/index.html"), "utf8");
assert(archivesHtml.length < 200 * 1024, `Archives HTML too large: ${(archivesHtml.length / 1024).toFixed(1)} KB`);
assert((archivesHtml.match(/<style\b/g) ?? []).length <= 2, "Archives HTML has per-card View Transition <style> bloat");

const tagsHtml = await readFile(join(dist, "tags/index.html"), "utf8");
assert(tagsHtml.length < 30 * 1024, `Tags HTML too large: ${(tagsHtml.length / 1024).toFixed(1)} KB`);
assert((tagsHtml.match(/<style\b/g) ?? []).length <= 2, "Tags HTML has per-tag View Transition <style> bloat");

const searchHtml = await readFile(join(dist, "search/index.html"), "utf8");
assert(searchHtml.includes(`href="/search/${metaFile}"`), "Search page missing meta index preload");
assert(searchHtml.includes('id="search-input"'), "Search page missing SSR search input");

// 4. Post page invariants (check sample post + image post)
const postDirs = (await readdir(join(dist, "posts"), { withFileTypes: true }))
  .filter(e => e.isDirectory() && e.name.startsWith("issue-"))
  .map(e => e.name);
assert(postDirs.length === metaData.length, `Post count (${postDirs.length}) !== search index count (${metaData.length})`);

let checkedImagePost = false;
let checkedHeadingPost = false;
for (const dir of postDirs) {
  const html = await readFile(join(dist, "posts", dir, "index.html"), "utf8");
  assert((html.match(/property="og:type"/g) ?? []).length === 1, `Duplicate og:type in /posts/${dir}/`);
  assert(!html.includes("data-astro-rerun"), `Unbundled inline rerun script still present in /posts/${dir}/`);
  assert(html.includes('class="progress-bar"'), `Missing reading progress bar in /posts/${dir}/`);
  if (!checkedImagePost && /<article[^>]*id="article"[\s\S]*?<img\b/.test(html)) {
    const article = html.match(/<article[^>]*id="article"[^>]*>([\s\S]*?)<\/article>/)?.[1] ?? "";
    assert(article.includes('decoding="async"'), `Article images missing decoding="async" in /posts/${dir}/`);
    assert(article.includes('fetchpriority="high"'), `First article image missing fetchpriority="high" in /posts/${dir}/`);
    checkedImagePost = true;
  }
  if (!checkedHeadingPost && html.includes('class="heading-link')) {
    checkedHeadingPost = true;
  }
}
assert(checkedImagePost, "Did not find any post with optimized images");
assert(checkedHeadingPost, "Did not find any post with build-time heading links");

// 5. OG PNG compression & presence
const siteOgBytes = (await stat(join(dist, "og.png"))).size;
assert(siteOgBytes > 1000 && siteOgBytes < 40 * 1024, `Unexpected /og.png size: ${siteOgBytes} bytes`);

console.log(
  `Site verification passed: ${postDirs.length} posts, ${fontFiles.length} woff2 (${(totalFontBytes / 1024).toFixed(1)} KB), home=${(homeHtml.length / 1024).toFixed(1)} KB, archives=${(archivesHtml.length / 1024).toFixed(1)} KB, og.png=${(siteOgBytes / 1024).toFixed(1)} KB`,
);
