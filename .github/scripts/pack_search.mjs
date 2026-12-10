// Post-build optimizer:
// 1. Builds a two-tier, content-hashed, CJK-first JSON search index directly from
//    rendered post HTML:
//      - meta-<hash>.json (~15KB gz): titles, dates, tags, article headings, excerpts
//      - body-<hash>.json (~190KB gz): cleaned full-text bodies for deep search
// 2. Injects search preload hints & global warmup attributes across pages.
// 3. Strips non-essential HTML comments safely across all built HTML files.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const dist = process.argv[2] ?? "output/dist";

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#169;/g, "©")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) =>
      String.fromCodePoint(parseInt(n, 16)),
    );
}

function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function stripHtmlComments(html) {
  return html.replace(
    /<(script|style|pre|code)\b[^>]*>[\s\S]*?<\/\1>|<!--(?!\[if\b)[\s\S]*?-->/gi,
    (match, tag) => (tag ? match : ""),
  );
}

async function walkHtml(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkHtml(full)));
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      files.push(full);
    }
  }
  return files;
}

const postsDir = join(dist, "posts");
const records = [];

for (const entry of await readdir(postsDir, { withFileTypes: true })) {
  if (!entry.isDirectory() || !entry.name.startsWith("issue-")) continue;
  const issueId = entry.name.slice("issue-".length);
  const htmlPath = join(postsDir, entry.name, "index.html");
  let html;
  try {
    html = await readFile(htmlPath, "utf8");
  } catch {
    continue;
  }

  const titleMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : entry.name;

  const dateMatch =
    html.match(
      /<meta property="article:published_time" content="(\d{4}-\d{2}-\d{2})/i,
    ) ?? html.match(/<time[^>]+datetime="(\d{4}-\d{2}-\d{2})/i);
  const date = dateMatch ? dateMatch[1] : "";

  const tags = [];
  for (const m of html.matchAll(
    /href="[^"]*\/tags\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const tag = stripTags(m[1]);
    if (tag && !tags.includes(tag) && tag !== "Tags" && tag !== "Top") {
      tags.push(tag);
    }
  }

  const articleMatch = html.match(
    /<article[^>]*id="article"[^>]*>([\s\S]*?)<\/article>/i,
  );
  let articleHtml = articleMatch ? articleMatch[1] : "";
  articleHtml = articleHtml.replace(
    /<div class="not-prose[^"]*"[\s\S]*?<\/div>\s*$/i,
    "",
  );

  // Extract only real article section headings (before Reactions / comments).
  const beforeCommentsHtml = articleHtml.split(
    /<h2[^>]*id="reactions"|<h3[^>]*>[^<]*<\/h3>\s*<p><a[^>]*>View comment<\/a>/i,
  )[0];
  const headings = [];
  for (const hm of beforeCommentsHtml.matchAll(
    /<h([2-4])[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/gi,
  )) {
    const id = hm[2];
    const cleanText = stripTags(
      hm[3].replace(/<a[^>]*class="[^"]*heading-link[^"]*"[\s\S]*?<\/a>/gi, ""),
    );
    if (cleanText && cleanText !== "Reactions") {
      headings.push([id, cleanText]);
    }
  }

  // Clean body text: drop heading "#" links, "View comment" boilerplate, and raw long URLs.
  const body = stripTags(
    articleHtml.replace(
      /<a[^>]*class="[^"]*heading-link[^"]*"[\s\S]*?<\/a>/gi,
      "",
    ),
  )
    .replace(/View comment\s*·\s*\d{4}-\d{2}-\d{2}/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const excerpt = body.slice(0, 60);
  records.push({ issueId, title, date, tags, headings, excerpt, body });
}

records.sort(
  (a, b) =>
    b.date.localeCompare(a.date) || Number(b.issueId) - Number(a.issueId),
);

// Tier 1: ultra-compact metadata tuple array for instant cold search (<3ms)
const metaJson = JSON.stringify(
  records.map(r => [r.issueId, r.title, r.date, r.tags, r.headings, r.excerpt]),
);
// Tier 2: parallel full-text body array loaded on first query
const bodyJson = JSON.stringify(records.map(r => r.body));

const metaHash = createHash("sha256")
  .update(metaJson)
  .digest("hex")
  .slice(0, 12);
const bodyHash = createHash("sha256")
  .update(bodyJson)
  .digest("hex")
  .slice(0, 12);

const searchDir = join(dist, "search");
const metaPublicPath = `/search/meta-${metaHash}.json`;
const bodyPublicPath = `/search/body-${bodyHash}.json`;

await mkdir(searchDir, { recursive: true });
await Promise.all([
  writeFile(join(searchDir, `meta-${metaHash}.json`), metaJson),
  writeFile(join(searchDir, `body-${bodyHash}.json`), bodyJson),
  rm(join(dist, "pagefind"), { recursive: true, force: true }),
]);

const htmlFiles = await walkHtml(dist);
const searchPagePath = join(dist, "search/index.html");

await Promise.all(
  htmlFiles.map(async file => {
    let html = await readFile(file, "utf8");
    html = stripHtmlComments(html);
    html = html.replace(
      "<html ",
      `<html data-search-meta="${metaPublicPath}" data-search-body="${bodyPublicPath}" `,
    );
    if (file === searchPagePath) {
      const preload = `<link rel="preload" as="fetch" href="${metaPublicPath}" crossorigin>`;
      html = html.replace("<head>", `<head>${preload}`);
    }
    await writeFile(file, html);
  }),
);

console.log(
  `Built two-tier search index (${records.length} posts): ${metaPublicPath} (${(Buffer.byteLength(metaJson) / 1024).toFixed(1)} KB), ${bodyPublicPath} (${(Buffer.byteLength(bodyJson) / 1024).toFixed(1)} KB); optimized ${htmlFiles.length} HTML files`,
);
