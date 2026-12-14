import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";

// Support either `<rootDir>` (default "output") or legacy positional paths.
const firstArg = process.argv[2];
const isLegacyArgs = Boolean(firstArg && firstArg.endsWith(".astro"));
const rootDir = isLegacyArgs ? "output" : (firstArg ?? "output");

const headerPath = isLegacyArgs
  ? process.argv[2]
  : join(rootDir, "src/components/Header.astro");
const configPath = isLegacyArgs
  ? (process.argv[3] ?? join(rootDir, "astro-paper.config.ts"))
  : join(rootDir, "astro-paper.config.ts");
const postsPath = isLegacyArgs
  ? (process.argv[4] ?? join(rootDir, "src/content/posts"))
  : join(rootDir, "src/content/posts");
const postOgPath = isLegacyArgs
  ? (process.argv[5] ?? join(rootDir, "src/pages/posts/[...slug]/index.png.ts"))
  : join(rootDir, "src/pages/posts/[...slug]/index.png.ts");
const siteOgPath = isLegacyArgs
  ? (process.argv[6] ?? join(rootDir, "src/pages/og.png.ts"))
  : join(rootDir, "src/pages/og.png.ts");
const ogFontSourceDir = process.env.OG_CJK_FONT_DIR ?? ".cache/fonts";
const ogFontTargetDir = isLegacyArgs
  ? (process.argv[7] ?? join(rootDir, "src/assets/fonts"))
  : join(rootDir, "src/assets/fonts");
const astroConfigPath = isLegacyArgs
  ? (process.argv[8] ?? join(rootDir, "astro.config.ts"))
  : join(rootDir, "astro.config.ts");
const postPagePath = isLegacyArgs
  ? (process.argv[9] ?? join(rootDir, "src/pages/posts/[...slug]/index.astro"))
  : join(rootDir, "src/pages/posts/[...slug]/index.astro");
const homePagePath = isLegacyArgs
  ? (process.argv[10] ?? join(rootDir, "src/pages/index.astro"))
  : join(rootDir, "src/pages/index.astro");
const postsIndexPath = isLegacyArgs
  ? (process.argv[11] ?? join(rootDir, "src/pages/posts/[...page].astro"))
  : join(rootDir, "src/pages/posts/[...page].astro");
const tagPagePath = isLegacyArgs
  ? (process.argv[12] ?? join(rootDir, "src/pages/tags/[tag]/[...page].astro"))
  : join(rootDir, "src/pages/tags/[tag]/[...page].astro");
const searchPagePath = isLegacyArgs
  ? (process.argv[13] ?? join(rootDir, "src/pages/search.astro"))
  : join(rootDir, "src/pages/search.astro");
const cardPath = isLegacyArgs
  ? (process.argv[14] ?? join(rootDir, "src/components/Card.astro"))
  : join(rootDir, "src/components/Card.astro");

const tagComponentPath = join(rootDir, "src/components/Tag.astro");
const datetimeComponentPath = join(rootDir, "src/components/Datetime.astro");
const mainComponentPath = join(rootDir, "src/components/Main.astro");
const layoutPath = join(rootDir, "src/layouts/Layout.astro");
const postLayoutPath = join(rootDir, "src/layouts/PostLayout.astro");
const aboutPagePath = join(rootDir, "src/pages/about.astro");
const globalCssPath = join(rootDir, "src/styles/global.css");
const articleCssPath = join(rootDir, "src/styles/article.css");
const backButtonPath = join(
  rootDir,
  "src/pages/posts/[...slug]/_components/BackButton.astro",
);
const backToTopPath = join(
  rootDir,
  "src/pages/posts/[...slug]/_components/BackToTopButton.astro",
);
const postTocPath = join(
  rootDir,
  "src/pages/posts/[...slug]/_components/PostToc.astro",
);
const tocListPath = join(
  rootDir,
  "src/pages/posts/[...slug]/_components/TocList.astro",
);
const packageJsonPath = join(rootDir, "package.json");
const defaultOgJpgPath = join(rootDir, "public/default-og.jpg");
const astroAssetsDir = new URL("../astro/", import.meta.url);

const { SOCIAL_X_URL, SOCIAL_TELEGRAM_URL } = process.env;
if (!SOCIAL_X_URL || !SOCIAL_TELEGRAM_URL) {
  throw new Error(
    "SOCIAL_X_URL and SOCIAL_TELEGRAM_URL must be configured in the workflow",
  );
}

function replaceExactly(source, pattern, replacement, description, path) {
  const matches = source.split(pattern).length - 1;
  if (matches !== 1) {
    throw new Error(
      `Expected exactly one ${description} in ${path}, found ${matches}`,
    );
  }
  return source.replace(pattern, () => replacement);
}

// 1. Copy custom Astro components, scripts, and build-time rehype plugin.
await Promise.all([
  mkdir(join(rootDir, "src/custom"), { recursive: true }),
  mkdir(join(rootDir, "src/scripts"), { recursive: true }),
  mkdir(join(rootDir, "src/utils"), { recursive: true }),
  mkdir(ogFontTargetDir, { recursive: true }),
]);

await Promise.all([
  copyFile(
    new URL("Head.astro", astroAssetsDir),
    join(rootDir, "src/custom/Head.astro"),
  ),
  copyFile(
    new URL("BodyEnd.astro", astroAssetsDir),
    join(rootDir, "src/custom/BodyEnd.astro"),
  ),
  copyFile(
    new URL("stats.astro", astroAssetsDir),
    join(rootDir, "src/pages/stats.astro"),
  ),
  copyFile(
    new URL("archives.astro", astroAssetsDir),
    join(rootDir, "src/pages/archives/index.astro"),
  ),
  // Preserve existing bookmarks while keeping /tags/<slug>/ in place.
  writeFile(
    join(rootDir, "src/pages/tags/index.astro"),
    `---
import { getRelativeLocaleUrl } from "astro:i18n";
import config from "@/config";
const locale = Astro.currentLocale ?? config.site.lang;
return Astro.redirect(getRelativeLocaleUrl(locale, "stats/"), 301);
---
`,
  ),
  copyFile(
    new URL("shell.ts", astroAssetsDir),
    join(rootDir, "src/scripts/shell.ts"),
  ),
  copyFile(
    new URL("post.ts", astroAssetsDir),
    join(rootDir, "src/scripts/post.ts"),
  ),
  copyFile(
    new URL("lightbox.ts", astroAssetsDir),
    join(rootDir, "src/scripts/lightbox.ts"),
  ),
  copyFile(
    new URL("remarkStats.mjs", astroAssetsDir),
    join(rootDir, "src/utils/remarkStats.mjs"),
  ),
  copyFile(
    new URL("rehypeOptimize.mjs", astroAssetsDir),
    join(rootDir, "src/utils/rehypeOptimize.mjs"),
  ),
  copyFile(
    `${ogFontSourceDir}/NotoSansCJKsc-Regular.otf`,
    `${ogFontTargetDir}/NotoSansCJKsc-Regular.otf`,
  ),
  copyFile(
    `${ogFontSourceDir}/NotoSansCJKsc-Bold.otf`,
    `${ogFontTargetDir}/NotoSansCJKsc-Bold.otf`,
  ),
  // Remove generic 145KB AstroPaper placeholder so default OG falls back to branded /og.png (~10KB).
  rm(defaultOgJpgPath, { force: true }),
  // Remove unused TOC components so Tailwind v4 does not emit dead TOC CSS.
  rm(postTocPath, { force: true }),
  rm(tocListPath, { force: true }),
]);

// 2. Customize Header navigation (Top, Stats, and About -> issue-282).
{
  const header = await readFile(headerPath, "utf8");
  const defaultNav = `        <li class="col-span-2">
          <a
            href={getRelativeLocaleUrl(locale, "tags")}
            class:list={{ "active-nav": isActive("/tags") }}
          >
            {t.nav.tags}
          </a>
        </li>
        <li class="col-span-2">
          <a
            href={getRelativeLocaleUrl(locale, "about")}
            class:list={{ "active-nav": isActive("/about") }}
          >
            {t.nav.about}
          </a>
        </li>`;

  const tagNav = `        <li class="col-span-2">
          <a
            href={getRelativeLocaleUrl(locale, "tags/top")}
            class:list={{ "active-nav": isActive("/tags/top") }}
          >
            Top
          </a>
        </li>
        <li class="col-span-2">
          <a
            href={getRelativeLocaleUrl(locale, "stats")}
            data-astro-prefetch="false"
            class:list={{ "active-nav": isActive("/stats") }}
          >
            Stats
          </a>
        </li>
        <li class="col-span-2">
          <a
            href={getRelativeLocaleUrl(locale, "posts/issue-282")}
            class:list={{ "active-nav": isActive("/about") }}
          >
            {t.nav.about}
          </a>
        </li>`;

  const activeNavFunction = "const isActive = (path: string) => {";
  const withNav = replaceExactly(
    header,
    defaultNav,
    tagNav,
    "default Tags and About navigation items",
    headerPath,
  );
  const customizedHeader = replaceExactly(
    withNav,
    activeNavFunction,
    `${activeNavFunction}
  const [, section, slug] = currentPath.split("/");
  if (section === "tags" && slug === "top") return path === "/tags/top";
  if ((section === "tags" && slug === "about") || currentPath === "/posts/issue-282") {
    return path === "/about";
  }
  if (section === "tags") return path === "/stats";
  if (path === "/tags/top") return false;
`,
    "navigation active-state function",
    headerPath,
  )
    // Keep the full navigation within the layout at the 640px breakpoint.
    .replace("sm:gap-x-5", "sm:gap-x-2 md:gap-x-5")
    .replace("sm:[&>li>a]:px-2", "sm:[&>li>a]:px-1 md:[&>li>a]:px-2")
    .replace(/\n<script>[\s\S]*?<\/script>\s*$/, "\n");
  await writeFile(headerPath, customizedHeader);

  const breadcrumbPath = join(rootDir, "src/components/Breadcrumb.astro");
  const breadcrumb = await readFile(breadcrumbPath, "utf8");
  await writeFile(breadcrumbPath, replaceExactly(
    breadcrumb,
    "getRelativeLocaleUrl(locale, breadcrumb)",
    'getRelativeLocaleUrl(locale, breadcrumb === "tags" ? "stats/" : breadcrumb)',
    "breadcrumb link",
    breadcrumbPath,
  ));
}

// 3. Customize astro-paper.config.ts (socials + toc: false).
{
  const config = await readFile(configPath, "utf8");
  const socialsStart = config.indexOf("\n  socials:");
  const shareLinksStart = config.indexOf("\n  shareLinks:", socialsStart);
  if (socialsStart < 0 || shareLinksStart < 0) {
    throw new Error(`Could not find the socials configuration in ${configPath}`);
  }

  const socialsBlock = config.slice(socialsStart, shareLinksStart);
  const githubURL = socialsBlock.match(
    /\{\s*name:\s*"github",\s*url:\s*("[^"]+")\s*\}/,
  )?.[1];
  if (!githubURL) {
    throw new Error(
      `Could not preserve the GitHub social link in ${configPath}`,
    );
  }

  const socialLinks = `
  socials: [
    { name: "github", url: ${githubURL} },
    { name: "x", url: ${JSON.stringify(SOCIAL_X_URL)} },
    { name: "telegram", url: ${JSON.stringify(SOCIAL_TELEGRAM_URL)} },
  ],`;

  const siteConfig = replaceExactly(
    config.slice(0, socialsStart) + socialLinks + config.slice(shareLinksStart),
    "  features: {",
    "  features: {\n    toc: false,",
    "features configuration",
    configPath,
  );
  await writeFile(configPath, siteConfig);
}

// 4. Clean up generated post Markdown (strip attribution + Comments heading, compact CTA).
{
  const generatedCommentsHeading =
    /\n## Comments\n(?=\n### [^\n]+\n\n\[View comment\]\()/;
  const generatedIssueAttribution =
    /^> Originally published as \[GitHub issue #\d+\]\((https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)\)\.\r?\n(?:\r?\n)?/m;
  const isoCommentTimestamp = /(\[View comment\]\([^)]+\) · \d{4}-\d{2}-\d{2})T[\d:]+Z/g;
  let customizedCommentSections = 0;

  for (const entry of await readdir(postsPath, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;

    const postPath = `${postsPath}/${entry.name}`;
    const post = await readFile(postPath, "utf8");
    const issueUrl = post.match(generatedIssueAttribution)?.[1];
    const postWithoutAttribution = post.replace(generatedIssueAttribution, "");
    let customizedPost = postWithoutAttribution.replace(
      generatedCommentsHeading,
      "",
    );
    if (customizedPost !== postWithoutAttribution) {
      customizedCommentSections += 1;
    }
    customizedPost = customizedPost.replace(isoCommentTimestamp, "$1");
    if (issueUrl) {
      customizedPost = `${customizedPost.trimEnd()}\n\n<div class="not-prose mt-8">\n  <a href="${issueUrl}#new_comment_field" class="add-comment-btn">Add comment</a>\n</div>\n`;
    }
    if (customizedPost === post) continue;

    await writeFile(postPath, customizedPost);
  }

  if (customizedCommentSections === 0) {
    throw new Error(
      `Could not find any generated comment sections in ${postsPath}`,
    );
  }
}

// 5. Optimize astro.config.ts:
//    - Single variable WOFF2 font for Google Sans Code (1 file ~22KB vs 20 files ~915KB)
//    - Do NOT register 32MB NotoSansCJKsc OTFs as public web fonts
//    - Enable hover prefetchAll & inlineStylesheets: "auto"
//    - Register build-time rehypeOptimize plugin + Shiki SQL language aliases
async function optimizeAstroConfig(path) {
  let source = await readFile(path, "utf8");

  source = replaceExactly(
    source,
    'import { rehypeTableWrapper } from "./src/utils/rehypeTableWrapper";',
    'import remarkBreaks from "remark-breaks";\nimport { remarkStats } from "./src/utils/remarkStats.mjs";\nimport { rehypeTableWrapper } from "./src/utils/rehypeTableWrapper";\nimport { rehypeOptimize } from "./src/utils/rehypeOptimize.mjs";',
    "rehypeTableWrapper import",
    path,
  );

  // GitHub Issues render single newlines inside paragraphs as line breaks.
  source = replaceExactly(
    source,
    "rehypePlugins: [",
    "remarkPlugins: [remarkStats, remarkBreaks],\n      rehypePlugins: [",
    "Markdown plugin configuration",
    path,
  );

  source = replaceExactly(
    source,
    "rehypeTableWrapper,",
    "rehypeTableWrapper,\n        rehypeOptimize,",
    "rehypePlugins list",
    path,
  );

  source = replaceExactly(
    source,
    '      wrap: false,',
    '      wrap: false,\n      langAlias: { SQL: "sql", mysql: "sql", MySQL: "sql" },',
    "shikiConfig wrap option",
    path,
  );

  const fontBlockRegex =
    /  fonts: \[\n    \{\n      name: "Google Sans Code",[\s\S]*?    \},\n  \],/;
  if (!fontBlockRegex.test(source)) {
    throw new Error(`Could not find Google Sans Code fonts block in ${path}`);
  }
  source = source.replace(
    fontBlockRegex,
    `  prefetch: {
    defaultStrategy: "hover",
    prefetchAll: true,
  },
  build: {
    inlineStylesheets: "auto",
  },
  fonts: [
    {
      name: "Google Sans Code",
      cssVariable: "--font-google-sans-code",
      provider: fontProviders.google(),
      fallbacks: ["monospace"],
      weights: ["400 700"],
      styles: ["normal"],
      subsets: ["latin"],
      formats: ["woff2"],
    },
  ],`,
  );

  await writeFile(path, source);
}

// 6. Split article-only CSS (typography + Shiki) out of global.css, exclude content/*.md from Tailwind scan,
//    and drop unused Obsidian callout theme.
async function splitGlobalCss() {
  const globalCss = await readFile(globalCssPath, "utf8");
  let stripped = replaceExactly(
    globalCss,
    '@import "tailwindcss";\n',
    '@import "tailwindcss" source("../");\n@source not "../content";\n@source not "../pages/stats.astro";\n@source not "../pages/archives/index.astro";\n',
    "tailwindcss import",
    globalCssPath,
  );
  stripped = replaceExactly(
    stripped,
    '@import "./typography.css";\n',
    "",
    "typography.css import",
    globalCssPath,
  );
  stripped = replaceExactly(
    stripped,
    '@import "rehype-callouts/theme/obsidian";\n',
    "",
    "rehype-callouts theme import",
    globalCssPath,
  );
  await writeFile(globalCssPath, stripped);
  await copyFile(new URL("article.css", astroAssetsDir), articleCssPath);

  const postLayout = await readFile(postLayoutPath, "utf8");
  const updatedPostLayout = replaceExactly(
    postLayout,
    'import config from "@/config";',
    'import config from "@/config";\nimport "@/styles/article.css";',
    "PostLayout config import",
    postLayoutPath,
  );
  await writeFile(postLayoutPath, updatedPostLayout);

  const aboutPage = await readFile(aboutPagePath, "utf8");
  const updatedAbout = replaceExactly(
    aboutPage,
    'import config from "@/config";',
    'import config from "@/config";\nimport "@/styles/article.css";',
    "about page config import",
    aboutPagePath,
  );
  await writeFile(aboutPagePath, updatedAbout);
}

// 7. Optimize Layout.astro & PostLayout.astro:
//    - Preload the single variable WOFF2 font
//    - Fix duplicate og:type meta tag
//    - Define shared SVG icon <symbol> sprite once per page (#ic-cal, #ic-hash)
async function optimizeLayouts() {
  let layout = await readFile(layoutPath, "utf8");
  layout = replaceExactly(
    layout,
    "  canonicalURL?: string;\n};",
    "  canonicalURL?: string;\n  ogType?: string;\n};",
    "Layout Props",
    layoutPath,
  );
  layout = replaceExactly(
    layout,
    "  canonicalURL = new URL(Astro.url.pathname, Astro.site).href,\n} = Astro.props;",
    '  canonicalURL = new URL(Astro.url.pathname, Astro.site).href,\n  ogType = "website",\n} = Astro.props;',
    "Layout props destructuring",
    layoutPath,
  );
  layout = replaceExactly(
    layout,
    '    <link rel="icon" href={getAssetPath("favicon.ico")} />\n',
    "",
    "missing favicon.ico link",
    layoutPath,
  );
  layout = replaceExactly(
    layout,
    `    <Font
      cssVariable="--font-google-sans-code"
      preload={[{ subset: "latin", weight: 400, style: "normal" }]}
    />`,
    `    <Font
      cssVariable="--font-google-sans-code"
      preload
    />`,
    "Layout Font preload",
    layoutPath,
  );
  layout = replaceExactly(
    layout,
    '<meta property="og:type" content="website" />',
    '<meta property="og:type" content={ogType} />',
    "Layout og:type meta",
    layoutPath,
  );
  layout = layout.replace(
    /<script is:inline>[\s\S]*?<\/script>/,
    `<script is:inline>(()=>{const t=localStorage.getItem("theme")??(matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light"),r=document.firstElementChild;r?.setAttribute("data-theme",t);r?.classList.toggle("dark",t==="dark");window.__theme={value:t};})();</script>`,
  );
  const svgSprite = `<svg class="hidden" aria-hidden="true"><defs><symbol id="ic-cal" viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM16 3v4M8 3v4M4 11h16M7 14h.013M10.01 14h.005M13.01 14h.005M16.015 14h.005M13.015 17h.005M7.01 17h.005M10.01 17h.005"/></symbol><symbol id="ic-hash" viewBox="0 0 24 24"><path d="M5 9h14M5 15h14M11 4 7 20M17 4l-4 16"/></symbol></defs></svg>`;
  layout = replaceExactly(
    layout,
    `    <slot />
    <script>
      import "@/scripts/theme";
    </script>`,
    `    ${svgSprite}\n    <slot />`,
    "Layout body slot and theme script",
    layoutPath,
  );
  await writeFile(layoutPath, layout);

  let postLayout = await readFile(postLayoutPath, "utf8");
  postLayout = replaceExactly(
    postLayout,
    "<Layout {title} {description} {ogImage} {canonicalURL}>",
    '<Layout {title} {description} {ogImage} {canonicalURL} ogType="article">',
    "PostLayout Layout tag",
    postLayoutPath,
  );
  postLayout = replaceExactly(
    postLayout,
    '    <!-- Override og:type for article pages -->\n    <meta property="og:type" content="article" />\n',
    "",
    "PostLayout duplicate og:type",
    postLayoutPath,
  );
  await writeFile(postLayoutPath, postLayout);
}

// 8. Eliminate View Transition per-card/per-tag <style> bloat, compact HTML, & use shared SVG sprite.
async function optimizeCardAndTagAndDatetime() {
  // Card.astro: native CSS view-transition-name without per-card style tags
  // + compact shared classes + content-visibility: auto + hide duplicate description
  let card = await readFile(cardPath, "utf8");
  card = replaceExactly(
    card,
    '<li class="my-6">',
    '<li class="post-card">',
    "Card list item",
    cardPath,
  );
  card = replaceExactly(
    card,
    `    class:list={[
      "text-accent inline-block text-lg font-medium",
      "decoration-dashed underline-offset-4 hover:underline",
      "focus-visible:no-underline focus-visible:underline-offset-0",
    ]}`,
    '    class="card-link"',
    "Card link classes",
    cardPath,
  );
  card = replaceExactly(
    card,
    "<Heading transition:name={toTransitionName(id)}>",
    "<Heading style={{ viewTransitionName: toTransitionName(id) }}>",
    "Card Heading transition:name",
    cardPath,
  );
  card = replaceExactly(
    card,
    "<Datetime {...props} />",
    "<Datetime pubDatetime={props.pubDatetime} timezone={props.timezone} />",
    "card creation date",
    cardPath,
  );
  card = replaceExactly(
    card,
    "<p>{description}</p>",
    "{description.trim() !== title.trim() && <p>{description}</p>}",
    "post card description",
    cardPath,
  );
  await writeFile(cardPath, card);

  // Tag.astro: native CSS view-transition-name + shared SVG <use href="#ic-hash"/>
  let tag = await readFile(tagComponentPath, "utf8");
  tag = replaceExactly(
    tag,
    'import IconHash from "@/assets/icons/IconHash.svg";\n',
    "",
    "Tag IconHash import",
    tagComponentPath,
  );
  tag = replaceExactly(
    tag,
    "    transition:name={tag}",
    "    style={{ viewTransitionName: tag }}",
    "Tag transition:name",
    tagComponentPath,
  );
  tag = replaceExactly(
    tag,
    `    <IconHash
      class:list={[
        "opacity-80",
        { "size-5": size === "lg" },
        { "size-4": size === "sm" },
      ]}
    />`,
    `    <svg
      aria-hidden="true"
      class:list={[
        "ic-svg opacity-80",
        { "size-5": size === "lg" },
        { "size-4": size === "sm" },
      ]}
    ><use href="#ic-hash" /></svg>`,
    "Tag IconHash markup",
    tagComponentPath,
  );
  await writeFile(tagComponentPath, tag);

  // Datetime.astro: compact .dt-row + shared SVG <use href="#ic-cal"/>
  let dt = await readFile(datetimeComponentPath, "utf8");
  dt = replaceExactly(
    dt,
    'import IconCalendar from "@/assets/icons/IconCalendar.svg";\n',
    "",
    "Datetime IconCalendar import",
    datetimeComponentPath,
  );
  dt = replaceExactly(
    dt,
    'class:list={["text-muted-foreground flex items-center gap-x-2", className]}',
    'class:list={["dt-row", className]}',
    "Datetime wrapper classes",
    datetimeComponentPath,
  );
  dt = replaceExactly(
    dt,
    `  <IconCalendar
    class:list={[
      "inline-block size-6 min-w-5.5",
      { "scale-90": size === "sm" },
    ]}
  />`,
    `  <svg
    aria-hidden="true"
    class:list={[
      "ic-svg inline-block size-6 min-w-5.5",
      { "scale-90": size === "sm" },
    ]}
  ><use href="#ic-cal" /></svg>`,
    "Datetime IconCalendar markup",
    datetimeComponentPath,
  );
  await writeFile(datetimeComponentPath, dt);
}

// 9. Strip duplicated inline module scripts from Main, index, BackButton (all handled by cached shell.ts).
async function stripRedundantComponentScripts() {
  for (const p of [mainComponentPath, backButtonPath, homePagePath]) {
    const src = await readFile(p, "utf8");
    const stripped = src.replace(/\n<script>[\s\S]*?<\/script>\s*$/, "\n");
    if (stripped === src) {
      throw new Error(`Expected trailing <script> block in ${p}`);
    }
    await writeFile(p, stripped);
  }
}

// 10. Optimize post page & BackToTopButton:
//     - Replace 17KB unminified inline script with cached ES module "@/scripts/post"
//     - Remove unused PostToc import/render (toc: false -> eliminates dead TOC CSS & JS)
//     - Keep OG image cache version (?v=...)
//     - Replace BackToTopButton with zero-layout-thrash minimal implementation
async function optimizePostPage() {
  let post = await readFile(postPagePath, "utf8");
  // Keep modDatetime in article metadata, but show only the issue creation date.
  post = replaceExactly(
    post,
    "<Datetime {pubDatetime} {modDatetime} {timezone}",
    "<Datetime {pubDatetime} {timezone}",
    "post creation date",
    postPagePath,
  );
  post = replaceExactly(
    post,
    '  ogImageUrl = `${postUrl}/index.png`;',
    '  ogImageUrl = `${postUrl}/index.png?v=${import.meta.env.PUBLIC_OG_IMAGE_VERSION ?? "local"}`;',
    "dynamic OG image assignment",
    postPagePath,
  );
  post = replaceExactly(
    post,
    'import PostToc from "./_components/PostToc.astro";\n',
    "",
    "PostToc import",
    postPagePath,
  );
  post = replaceExactly(
    post,
    "      <PostToc headings={tocHeadings} />\n",
    "",
    "PostToc component usage",
    postPagePath,
  );
  post = replaceExactly(
    post,
    "  <Header />\n",
    '  <div class="progress-container" aria-hidden="true"><div id="myBar" class="progress-bar"></div></div>\n  <Header />\n',
    "Post page Header placement",
    postPagePath,
  );

  const inlineScriptIdx = post.indexOf("\n<script is:inline data-astro-rerun>");
  if (inlineScriptIdx < 0) {
    throw new Error(`Could not find inline post script in ${postPagePath}`);
  }
  post = `${post.slice(0, inlineScriptIdx)}\n<script>\n  import "@/scripts/post";\n</script>\n`;
  await writeFile(postPagePath, post);

  // Streamlined BackToTopButton (behavior handled by cached shell.ts, zero duplicated inline script)
  await writeFile(
    backToTopPath,
    `---
import type { MarkdownHeading } from "astro";
import IconArrowNarrowUp from "@/assets/icons/IconArrowNarrowUp.svg";
import { useTranslations } from "@/i18n";

type Props = { headings?: MarkdownHeading[] };
const t = useTranslations(Astro.currentLocale);
---

<div id="post-fab" class="post-fab" data-pagefind-ignore>
  <button type="button" class="post-fab-btn" aria-label={t.post.backToTop}>
    <span class="post-fab-progress" aria-hidden="true"></span>
    <IconArrowNarrowUp class="size-6" aria-hidden="true" />
  </button>
</div>

<style is:global>
  .post-fab {
    position: fixed;
    inset-block-end: 2rem;
    inset-inline-end: 1rem;
    z-index: 50;
    opacity: 0;
    translate: 0 3.5rem;
    visibility: hidden;
    transition: opacity 0.3s, translate 0.3s, visibility 0.3s;
  }
  .post-fab[data-visible] {
    opacity: 1;
    translate: 0;
    visibility: visible;
  }
  .post-fab-btn {
    position: relative;
    display: flex;
    width: 3.5rem;
    height: 3.5rem;
    align-items: center;
    justify-content: center;
    border-radius: 9999px;
    border: 2px solid transparent;
    background: var(--color-background) padding-box;
    color: var(--color-foreground);
    box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.15), 0 4px 6px -4px rgb(0 0 0 / 0.15);
  }
  .post-fab-progress {
    --fab-track: var(--color-muted-foreground);
    position: absolute;
    inset: -4px;
    z-index: -1;
    border-radius: inherit;
    background:
      conic-gradient(var(--color-accent) var(--progress, 0%), transparent 0),
      radial-gradient(closest-side, transparent calc(100% - 4px), var(--fab-track) 0 calc(100% - 2px), transparent 0);
  }
  @media (hover: hover) {
    .post-fab-btn:hover { color: var(--color-accent); }
  }
  .post-fab-btn:focus-visible {
    outline: 2px dashed var(--color-accent);
    outline-offset: 4px;
    color: var(--color-accent);
  }
  @media print {
    .post-fab { display: none !important; }
  }
</style>
`,
  );
}

// 11. Optimize OG image generation (read CJK OTFs once from disk + 8-bit palette PNG compression).
async function optimizeOgEndpoint(path, isSiteOg) {
  const fontDirLiteral = JSON.stringify(resolve(ogFontTargetDir));
  const code = isSiteOg
    ? `import type { APIRoute } from "astro";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import satori from "satori";
import sharp from "sharp";
import config from "@/config";

let fontsPromise: Promise<[Buffer, Buffer]> | undefined;
function loadFonts() {
  if (!fontsPromise) {
    const dir = ${fontDirLiteral};
    fontsPromise = Promise.all([
      readFile(join(dir, "NotoSansCJKsc-Regular.otf")),
      readFile(join(dir, "NotoSansCJKsc-Bold.otf")),
    ]);
  }
  return fontsPromise;
}

export const GET: APIRoute = async () => {
  const [regularData, boldData] = await loadFonts();

  const svg = await satori(
    {
      key: null,
      type: "div",
      props: {
        style: {
          background: "#fefbfb",
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "Noto Sans SC",
        },
        children: [
          {
            type: "div",
            props: {
              style: {
                position: "absolute",
                top: "-1px",
                right: "-1px",
                boxSizing: "border-box",
                border: "4px solid #000",
                background: "#ecebeb",
                opacity: "0.9",
                borderRadius: "4px",
                display: "flex",
                justifyContent: "center",
                margin: "2.5rem",
                width: "88%",
                height: "80%",
              },
            },
          },
          {
            type: "div",
            props: {
              style: {
                position: "relative",
                boxSizing: "border-box",
                border: "4px solid #000",
                background: "#fefbfb",
                borderRadius: "4px",
                display: "flex",
                justifyContent: "center",
                margin: "2rem",
                width: "88%",
                height: "80%",
              },
              children: {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    margin: "20px",
                    width: "90%",
                    height: "90%",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "center",
                          alignItems: "center",
                          height: "90%",
                          maxHeight: "90%",
                          overflow: "hidden",
                          textAlign: "center",
                        },
                        children: [
                          {
                            type: "p",
                            props: {
                              style: {
                                fontSize: 72,
                                fontWeight: "bold",
                                margin: "0 0 31px",
                                width: "100%",
                              },
                              children: config.site.title,
                            },
                          },
                          {
                            type: "p",
                            props: {
                              style: { fontSize: 28, margin: 0, width: "100%" },
                              children: config.site.description,
                            },
                          },
                        ],
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          justifyContent: "flex-end",
                          width: "100%",
                          marginBottom: "8px",
                          fontSize: 28,
                        },
                        children: {
                          type: "span",
                          props: {
                            style: { overflow: "hidden", fontWeight: "bold" },
                            children: new URL(config.site.url).hostname,
                          },
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
    {
      width: 1200,
      height: 630,
      embedFont: true,
      fonts: [
        { name: "Noto Sans SC", data: regularData, weight: 400, style: "normal" },
        { name: "Noto Sans SC", data: boldData, weight: 700, style: "normal" },
      ],
    }
  );

  const pngBuffer = await sharp(Buffer.from(svg))
    .png({ palette: true, quality: 90, compressionLevel: 9, effort: 10 })
    .toBuffer();

  return new Response(new Uint8Array(pngBuffer), {
    headers: { "Content-Type": "image/png" },
  });
};
`
    : `import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import satori from "satori";
import sharp from "sharp";
import { getPostSlug } from "@/utils/getPostPaths";
import { postFilter } from "@/utils/postFilter";
import config from "@/config";

let fontsPromise: Promise<[Buffer, Buffer]> | undefined;
function loadFonts() {
  if (!fontsPromise) {
    const dir = ${fontDirLiteral};
    fontsPromise = Promise.all([
      readFile(join(dir, "NotoSansCJKsc-Regular.otf")),
      readFile(join(dir, "NotoSansCJKsc-Bold.otf")),
    ]);
  }
  return fontsPromise;
}

export async function getStaticPaths() {
  if (!config.features.dynamicOgImage) {
    return [];
  }
  const posts = await getCollection("posts").then(p =>
    p.filter(post => postFilter(post) && !post.data.ogImage)
  );
  return posts.map(post => ({
    params: { slug: getPostSlug(post.id, post.filePath) },
    props: post,
  }));
}

export const GET: APIRoute = async ({ props }) => {
  if (!config.features.dynamicOgImage) {
    return new Response(null, { status: 404, statusText: "Not found" });
  }
  const [regularData, boldData] = await loadFonts();

  const svg = await satori(
    {
      key: null,
      type: "div",
      props: {
        style: {
          background: "#fefbfb",
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "Noto Sans SC",
        },
        children: [
          {
            type: "div",
            props: {
              style: {
                position: "absolute",
                top: "-1px",
                right: "-1px",
                boxSizing: "border-box",
                border: "4px solid #000",
                background: "#ecebeb",
                opacity: "0.9",
                borderRadius: "4px",
                display: "flex",
                justifyContent: "center",
                margin: "2.5rem",
                width: "88%",
                height: "80%",
              },
            },
          },
          {
            type: "div",
            props: {
              style: {
                position: "relative",
                boxSizing: "border-box",
                border: "4px solid #000",
                background: "#fefbfb",
                borderRadius: "4px",
                display: "flex",
                justifyContent: "center",
                margin: "2rem",
                width: "88%",
                height: "80%",
              },
              children: {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    margin: "20px",
                    width: "90%",
                    height: "90%",
                  },
                  children: [
                    {
                      type: "p",
                      props: {
                        style: {
                          fontSize: 72,
                          fontWeight: "bold",
                          margin: "17px 0 0",
                          maxHeight: "80%",
                          overflow: "hidden",
                        },
                        children: props.data.title,
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          justifyContent: "space-between",
                          width: "100%",
                          marginBottom: "8px",
                          fontSize: 28,
                        },
                        children: [
                          {
                            type: "span",
                            props: {
                              children: [
                                "by ",
                                {
                                  type: "span",
                                  props: {
                                    style: {
                                      overflow: "hidden",
                                      fontWeight: "bold",
                                    },
                                    children: props.data.author,
                                  },
                                },
                              ],
                            },
                          },
                          {
                            type: "span",
                            props: {
                              style: { overflow: "hidden", fontWeight: "bold" },
                              children: config.site.title,
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
    {
      width: 1200,
      height: 630,
      embedFont: true,
      fonts: [
        { name: "Noto Sans SC", data: regularData, weight: 400, style: "normal" },
        { name: "Noto Sans SC", data: boldData, weight: 700, style: "normal" },
      ],
    }
  );

  const pngBuffer = await sharp(Buffer.from(svg))
    .png({ palette: true, quality: 90, compressionLevel: 9, effort: 10 })
    .toBuffer();

  return new Response(new Uint8Array(pngBuffer), {
    headers: { "Content-Type": "image/png" },
  });
};
`;
  await writeFile(path, code);
}

// 12. Replace heavy @pagefind/default-ui with SSR search form + ultra-fast zero-WASM search.ts.
async function customizeSearch(path) {
  const controller = await readFile(new URL("search.ts", astroAssetsDir), "utf8");
  const searchAstro = `---
import { getRelativeLocaleUrl } from "astro:i18n";
import Layout from "@/layouts/Layout.astro";
import Header from "@/components/Header.astro";
import Breadcrumb from "@/components/Breadcrumb.astro";
import Main from "@/components/Main.astro";
import Footer from "@/components/Footer.astro";
import { useTranslations } from "@/i18n";
import config from "@/config";

const locale = Astro.currentLocale ?? config.site.lang;
const backUrl = config.features.showBackButton
  ? \`\${Astro.url.pathname}\`
  : getRelativeLocaleUrl(locale, "");
const t = useTranslations(locale);
---

<Layout title={\`\${t.pages.searchTitle} | \${config.site.title}\`}>
  <Header />
  <Breadcrumb />
  <Main pageTitle={t.pages.searchTitle} pageDesc={t.pages.searchDesc}>
    <div id="search-app" data-backurl={backUrl}>
      <div class="search-bar">
        <svg
          class="search-icon"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.35-4.35" />
        </svg>
        <input
          id="search-input"
          type="search"
          autocomplete="off"
          spellcheck="false"
          placeholder="Search posts… (press / or ⌘K)"
          aria-label="Search posts"
        />
        <button id="search-clear" type="button" class="hidden" aria-label="Clear search">
          Clear
        </button>
      </div>
      <p id="search-status" class="search-status" role="status" aria-live="polite"></p>
      <ul id="search-results" class="search-results"></ul>
    </div>
  </Main>
  <Footer />
</Layout>

<script>
${controller}</script>

<style is:global>
  #search-app {
    font-family: ui-monospace, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace;
  }
  .search-bar {
    position: relative;
    display: flex;
    align-items: center;
  }
  .search-icon {
    position: absolute;
    inset-inline-start: 0.875rem;
    color: var(--muted-foreground);
    pointer-events: none;
  }
  #search-input {
    width: 100%;
    padding: 0.75rem 4.5rem 0.75rem 2.75rem;
    border: 1px solid var(--border);
    border-radius: 0.375rem;
    background: var(--background);
    color: var(--foreground);
    font-size: 1rem;
    line-height: 1.5;
  }
  #search-input:focus-visible {
    outline: 2px dashed var(--accent);
    outline-offset: 1px;
  }
  #search-input::-webkit-search-cancel-button {
    display: none;
  }
  #search-clear {
    position: absolute;
    inset-inline-end: 0.5rem;
    padding: 0.25rem 0.5rem;
    border-radius: 0.25rem;
    color: var(--muted-foreground);
    font-size: 0.875rem;
  }
  #search-clear:hover {
    color: var(--accent);
  }
  .search-status {
    margin-block: 0.75rem 0.25rem;
    color: var(--muted-foreground);
    font-size: 0.875rem;
    min-height: 1.25rem;
  }
  .search-results {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .search-result-item {
    padding-block: 1rem;
    border-bottom: 1px dashed var(--border);
  }
  .search-result-item:last-of-type {
    border-bottom: 0;
  }
  .search-result-link {
    display: inline-block;
    color: var(--accent);
    font-size: 1.125rem;
    font-weight: 600;
    text-decoration-style: dashed;
    text-underline-offset: 4px;
  }
  .search-result-link:hover,
  .search-result-link.is-active {
    text-decoration: underline dashed;
    text-underline-offset: 4px;
  }
  .search-result-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.25rem;
    color: var(--muted-foreground);
    font-size: 0.8rem;
  }
  .search-result-tags {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.375rem;
  }
  .search-tag {
    opacity: 0.85;
  }
  .search-result-excerpt {
    margin-top: 0.375rem;
    font-size: 0.9rem;
    line-height: 1.6;
    opacity: 0.9;
  }
  .search-result-item mark {
    background: color-mix(in oklab, var(--accent) 22%, transparent);
    color: inherit;
    border-radius: 2px;
    padding-inline: 2px;
    font-weight: 600;
  }
  .search-subresults {
    list-style: none;
    margin: 0.5rem 0 0 0.75rem;
    padding-inline-start: 0.75rem;
    border-inline-start: 2px solid var(--border);
    font-size: 0.85rem;
  }
  .search-subresults li {
    margin-block: 0.25rem;
  }
  .search-subresults a {
    color: var(--foreground);
    opacity: 0.85;
  }
  .search-subresults a:hover {
    color: var(--accent);
    opacity: 1;
  }
</style>
`;
  await writeFile(path, searchAstro);
}

// 13. Skip Pagefind CLI in package.json build script (pack_search.mjs builds our fast JSON index).
async function optimizePackageJson(path) {
  const pkg = JSON.parse(await readFile(path, "utf8"));
  if (pkg.scripts?.build) {
    pkg.scripts.build = "astro check && astro build";
  }
  await writeFile(path, JSON.stringify(pkg, null, 2) + "\n");
}

// 14. Keep the site title in the header and group the homepage links together.
async function compactHomeIntro() {
  const source = await readFile(homePagePath, "utf8");
  const hero = source.match(/<section id="hero"[^>]*>[\s\S]*?<\/section>/)?.[0];
  if (!hero) throw new Error(`Missing home introduction in ${homePagePath}`);

  const intro = String.raw`<section id="hero" class="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h1 class="sr-only">{config.site.title}</h1>
      <p class="text-sm opacity-80 sm:text-base">The best is yet to come.</p>
      <div class="flex items-center gap-1">
        {socials.length > 0 && <Socials />}
        <LinkButton
          href={import.meta.env.BASE_URL.replace(/\/?$/, "/") + "rss.xml"}
          target="_blank"
          rel="noopener noreferrer"
          class="p-2 hover:rotate-6 sm:p-1"
          title="RSS Feed"
        >
          <IconRss class="size-6 opacity-90" />
          <span class="sr-only">RSS Feed</span>
        </LinkButton>
      </div>
    </section>`;
  const home = replaceExactly(source, hero, intro, "home introduction", homePagePath);
  await writeFile(homePagePath, home.replace('id="recent-posts" class="pt-12', 'id="recent-posts" class="pt-8'));
}

// 15. Omit introductory text on Posts and Top, and skip empty descriptions.
async function customizePageDescriptions() {
  const description = '<p class="mt-2 mb-6 italic">{pageDesc}</p>';
  for (const [path, original, replacement] of [
    [mainComponentPath, description, `{pageDesc && (${description})}`],
    [postsIndexPath, " pageDesc={t.pages.postsDesc}", ""],
    [tagPagePath, 'pageDesc={`${t.pages.tagDesc}', 'pageDesc={Astro.params.tag === "top" ? undefined : `${t.pages.tagDesc}'],
  ]) {
    const source = await readFile(path, "utf8");
    await writeFile(path, replaceExactly(source, original, replacement, "page description", path));
  }
}

// 16. Keep article navigation in the same publication order as Home, Posts, and Top.
const newestPublishedFirst =
  "(a, b) => b.data.pubDatetime.getTime() - a.data.pubDatetime.getTime()";

async function sortPostsByPublishDate(path) {
  const source = await readFile(path, "utf8");
  const customizedSource = replaceExactly(
    source,
    "getSortedPosts(posts)",
    `getSortedPosts(posts).sort(${newestPublishedFirst})`,
    "post list sorting",
    path,
  );
  await writeFile(path, customizedSource);
}

async function sortTopPostsByPublishDate(path) {
  const source = await readFile(path, "utf8");
  const paginate = "    return paginate(tagPosts, {";
  const customizedSource = replaceExactly(
    source,
    paginate,
    `    if (tag === "top") {
      tagPosts.sort(${newestPublishedFirst});
    }

${paginate}`,
    "tag pagination",
    path,
  );
  await writeFile(path, customizedSource);
}

await optimizeAstroConfig(astroConfigPath);
await splitGlobalCss();
await stripRedundantComponentScripts();
await compactHomeIntro();
await customizePageDescriptions();
// Finish rewriting the post template before changing its adjacent-post order.
await optimizePostPage();
await Promise.all([
  optimizeLayouts(),
  optimizeCardAndTagAndDatetime(),
  optimizeOgEndpoint(postOgPath, false),
  optimizeOgEndpoint(siteOgPath, true),
  customizeSearch(searchPagePath),
  optimizePackageJson(packageJsonPath),
  sortPostsByPublishDate(homePagePath),
  sortPostsByPublishDate(postsIndexPath),
  sortPostsByPublishDate(postPagePath),
  sortTopPostsByPublishDate(tagPagePath),
]);
