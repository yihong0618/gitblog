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

const archivePosts = archivesHtml.match(/<li><time datetime="/g) ?? [];
assert(archivePosts.length === metaData.length, "Every archived post should start with its publication date");

// Astro emits absolute URLs in Pages builds and root-relative paths in local previews.
const canonical = homeHtml.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
const site = new URL(process.env.BASE_URL ?? canonical ?? "http://localhost/");
site.pathname = site.pathname.replace(/\/?$/, "/");

function sitePath(href) {
  const url = new URL(href, site);
  if (url.origin !== site.origin || !url.pathname.startsWith(site.pathname)) return null;
  return url.pathname.slice(site.pathname.length).replace(/\/$/, "");
}

function links(html) {
  return Array.from(html.matchAll(/<a\b[^>]*?\shref="([^"]+)"[^>]*>/g), ([tag, href]) => ({
    tag, path: sitePath(href),
  }));
}

const tagsHtml = await readFile(join(dist, "tags/index.html"), "utf8");
const redirect = tagsHtml.match(/http-equiv="refresh"[^>]*url=([^"]+)"/i)?.[1];
assert(redirect && sitePath(redirect) === "stats", "Tags index must redirect to Stats");
const homeLinks = links(homeHtml);
assert(!homeLinks.some(link => link.path === "tags"), "Home still links to the old Tags index");

// Stats must ship as HTML with only the standard layout scripts.
const statsHtml = await readFile(join(dist, "stats/index.html"), "utf8");
const statsLink = homeLinks.find(link => link.path === "stats");
assert(statsLink, "Missing Stats link on home page");
assert(/\sdata-astro-prefetch="false"/.test(statsLink.tag), "Stats link must opt out of prefetch");
assert(Buffer.byteLength(statsHtml) < 30 * 1024, "Stats HTML exceeds 30 KB");
const tagDirs = (await readdir(join(dist, "tags"), { withFileTypes: true })).filter(entry => entry.isDirectory());
const statsMain = statsHtml.match(/<main\b[\s\S]*?<\/main>/)?.[0] ?? "";
const tagLinks = new Set(links(statsMain)
  .filter(link => link.path?.startsWith("tags/"))
  .map(link => decodeURIComponent(link.path.slice("tags/".length))));
assert(tagDirs.every(dir => tagLinks.has(dir.name)), "Stats must link to every tag");
assert((statsHtml.match(/<style\b/g) ?? []).length <= 2, "Stats has per-tag View Transition <style> bloat");
const scripts = html => html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? [];
const sharedScripts = new Set(scripts(homeHtml));
assert(scripts(statsHtml).every(script => sharedScripts.has(script)), "Stats added client-side scripts");
const totals = Object.fromEntries(
  Array.from(statsMain.matchAll(/<dt>([^<]+)<\/dt>\s*<dd>([\d,]+)<\/dd>/g), m => [m[1], Number(m[2].replaceAll(",", ""))]),
);
assert(totals.Posts === metaData.length, "Stats post count differs from search index");
assert(totals.Words > 0, "Invalid word count on Stats");
assert(totals["Posting days"] > 0 && totals["Posting days"] <= totals.Posts, "Invalid posting days on Stats");

const searchHtml = await readFile(join(dist, "search/index.html"), "utf8");
assert(searchHtml.includes(`href="/search/${metaFile}"`), "Search page missing meta index preload");
assert(searchHtml.includes('id="search-input"'), "Search page missing SSR search input");

// 4. Post page invariants and local image variants
const postDirs = (await readdir(join(dist, "posts"), { withFileTypes: true }))
  .filter(e => e.isDirectory() && e.name.startsWith("issue-"))
  .map(e => e.name);
assert(postDirs.length === metaData.length, `Post count (${postDirs.length}) !== search index count (${metaData.length})`);

// Archives run newest to oldest, so Previous Post points one row down.
const published = links(archivesHtml)
  .filter(link => link.tag.includes('class="card-link"'))
  .map(link => link.path);
const positions = new Map(published.map((path, index) => [path, index]));
assert(published.length === postDirs.length && positions.size === published.length, "Archives must link to every post once");

const imageFiles = new Set(await readdir(join(dist, "post-images")));
let checkedImagePost = false;
let checkedHeadingPost = false;
for (const dir of postDirs) {
  const html = await readFile(join(dist, "posts", dir, "index.html"), "utf8");
  assert((html.match(/property="og:type"/g) ?? []).length === 1, `Duplicate og:type in /posts/${dir}/`);
  assert(!html.includes("data-astro-rerun"), `Unbundled inline rerun script still present in /posts/${dir}/`);
  assert(html.includes('class="progress-bar"'), `Missing reading progress bar in /posts/${dir}/`);
  const position = positions.get(`posts/${dir}`);
  assert(position !== undefined, `Missing /posts/${dir}/ in archives`);
  const afterArticle = html.slice(html.lastIndexOf("</article>"), html.indexOf("</main>"));
  const adjacent = new Map();
  for (const [, href, content] of afterArticle.matchAll(/<a\b[^>]*\shref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const label = content.match(/<span>(Previous|Next) Post<\/span>/)?.[1];
    if (label) adjacent.set(label, sitePath(href));
  }
  assert(adjacent.get("Previous") === published[position + 1], `Wrong previous post for ${dir}`);
  assert(adjacent.get("Next") === published[position - 1], `Wrong next post for ${dir}`);

  const article = html.match(/<article[^>]*id="article"[^>]*>([\s\S]*?)<\/article>/)?.[1] ?? "";
  const images = article.match(/<img\b(?:[^">]|"[^"]*")*>/g) ?? [];
  for (const [i, image] of images.entries()) {
    const where = `image ${i + 1} in /posts/${dir}/`;
    assert(image.includes('decoding="'), `Missing decoding on ${where}`);
    assert(image.includes(i === 0 ? 'fetchpriority="' : 'loading="'), `Missing loading hint on ${where}`);
    if (image.includes('data-zoom-src="')) {
      assert(image.includes(' srcset="') && image.includes(' sizes="'), `Missing responsive sources on ${where}`);
    }
    for (const [, file] of image.matchAll(/\/post-images\/([0-9a-f]{20}\.webp)/g)) {
      assert(imageFiles.has(file), `Missing ${file} for ${where}`);
    }
    if (i === 0 && image.includes('decoding="async"') && image.includes('fetchpriority="high"')) {
      checkedImagePost = true;
    }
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
