import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";

const headerPath =
  process.argv[2] ?? "output/src/components/Header.astro";
const configPath = process.argv[3] ?? "output/astro-paper.config.ts";
const postsPath = process.argv[4] ?? "output/src/content/posts";
const postOgPath =
  process.argv[5] ?? "output/src/pages/posts/[...slug]/index.png.ts";
const siteOgPath = process.argv[6] ?? "output/src/pages/og.png.ts";
const ogFontSourceDir = process.env.OG_CJK_FONT_DIR ?? ".cache/fonts";
const ogFontTargetDir = process.argv[7] ?? "output/src/assets/fonts";
const astroConfigPath = process.argv[8] ?? "output/astro.config.ts";
const postPagePath =
  process.argv[9] ?? "output/src/pages/posts/[...slug]/index.astro";
const homePagePath = process.argv[10] ?? "output/src/pages/index.astro";
const postsIndexPath = process.argv[11] ?? "output/src/pages/posts/[...page].astro";
const tagPagePath = process.argv[12] ?? "output/src/pages/tags/[tag]/[...page].astro";
const searchPagePath = process.argv[13] ?? "output/src/pages/search.astro";
const cardPath = process.argv[14] ?? "output/src/components/Card.astro";
const { SOCIAL_X_URL, SOCIAL_TELEGRAM_URL } = process.env;
if (!SOCIAL_X_URL || !SOCIAL_TELEGRAM_URL) {
  throw new Error(
    "SOCIAL_X_URL and SOCIAL_TELEGRAM_URL must be configured in the workflow",
  );
}
const header = await readFile(headerPath, "utf8");
const config = await readFile(configPath, "utf8");

const defaultAboutNav = `        <li class="col-span-2">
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
            href={getRelativeLocaleUrl(locale, "posts/issue-282")}
            class:list={{ "active-nav": isActive("/about") }}
          >
            {t.nav.about}
          </a>
        </li>`;

const matches = header.split(defaultAboutNav).length - 1;
if (matches !== 1) {
  throw new Error(
    `Expected exactly one default About navigation item in ${headerPath}, found ${matches}`,
  );
}

const activeNavFunction = "const isActive = (path: string) => {";
const customizedHeader = replaceExactly(
  header.replace(defaultAboutNav, tagNav),
  activeNavFunction,
  `${activeNavFunction}
  const [, section, slug] = currentPath.split("/");
  if (section === "tags" && slug === "top") return path === "/tags/top";
  if ((section === "tags" && slug === "about") || currentPath === "/posts/issue-282") {
    return path === "/about";
  }
  if (path === "/tags/top") return false;
`,
  "navigation active-state function",
  headerPath,
);
await writeFile(headerPath, customizedHeader);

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
  throw new Error(`Could not preserve the GitHub social link in ${configPath}`);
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

const generatedCommentsHeading =
  /\n## Comments\n(?=\n### [^\n]+\n\n\[View comment\]\()/;
const generatedIssueAttribution =
  /^> Originally published as \[GitHub issue #\d+\]\((https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)\)\.\r?\n(?:\r?\n)?/m;
let customizedCommentSections = 0;

for (const entry of await readdir(postsPath, { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".md")) continue;

  const postPath = `${postsPath}/${entry.name}`;
  const post = await readFile(postPath, "utf8");
  const issueUrl = post.match(generatedIssueAttribution)?.[1];
  const postWithoutAttribution = post.replace(generatedIssueAttribution, "");
  let customizedPost = postWithoutAttribution.replace(generatedCommentsHeading, "");
  if (customizedPost !== postWithoutAttribution) customizedCommentSections += 1;
  if (issueUrl) {
    customizedPost = `${customizedPost.trimEnd()}\n\n<div class="not-prose" style="margin-top: 2rem;">
  <a href="${issueUrl}#new_comment_field" style="display: inline-flex; align-items: center; min-height: 44px; padding: 0.5rem 1rem; border: 1px solid currentColor; border-radius: 0.375rem; color: var(--color-accent, inherit); font-weight: 600; text-decoration: none;">Add comment</a>
</div>\n`;
  }
  if (customizedPost === post) continue;

  await writeFile(postPath, customizedPost);
}

if (customizedCommentSections === 0) {
  throw new Error(`Could not find any generated comment sections in ${postsPath}`);
}

function replaceExactly(source, pattern, replacement, description, path) {
  const matches = source.split(pattern).length - 1;
  if (matches !== 1) {
    throw new Error(
      `Expected exactly one ${description} in ${path}, found ${matches}`,
    );
  }
  return source.replace(pattern, replacement);
}

async function addCjkFontConfig(path) {
  let source = await readFile(path, "utf8");
  const fontsStart = `  fonts: [\n    {\n      name: "Google Sans Code",`;
  const fontsWithCjk = `  fonts: [\n    {\n      name: "Noto Sans SC",\n      cssVariable: "--font-noto-sans-sc",\n      provider: fontProviders.local(),\n      options: {\n        variants: [\n          {\n            src: ["./src/assets/fonts/NotoSansCJKsc-Regular.otf"],\n            weight: 400,\n            style: "normal",\n          },\n          {\n            src: ["./src/assets/fonts/NotoSansCJKsc-Bold.otf"],\n            weight: 700,\n            style: "normal",\n          },\n        ],\n      },\n    },\n    {\n      name: "Google Sans Code",`;
  source = replaceExactly(
    source,
    fontsStart,
    fontsWithCjk,
    "Astro fonts configuration",
    path,
  );
  await writeFile(path, source);
}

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

async function addCjkOgFont(path, routeUrl) {
  let source = await readFile(path, "utf8");
  const googleFonts = `  const fonts = fontData["--font-google-sans-code"];`;
  source = replaceExactly(
    source,
    googleFonts,
    `${googleFonts}\n  const cjkFonts = fontData["--font-noto-sans-sc"];`,
    "Google font data lookup",
    path,
  );

  const boldFontPath = `  const boldFontPath = getFontPathByWeight(fonts, 700);`;
  source = replaceExactly(
    source,
    boldFontPath,
    `${boldFontPath}\n  const cjkRegularFontPath = getFontPathByWeight(cjkFonts, 400);\n  const cjkBoldFontPath = getFontPathByWeight(cjkFonts, 700);`,
    "Google font path lookup",
    path,
  );

  const missingFontCheck = `  if (regularFontPath === undefined || boldFontPath === undefined) {`;
  source = replaceExactly(
    source,
    missingFontCheck,
    `  if (\n    regularFontPath === undefined ||\n    boldFontPath === undefined ||\n    cjkRegularFontPath === undefined ||\n    cjkBoldFontPath === undefined\n  ) {`,
    "missing font check",
    path,
  );

  const fontLoadEnd = `  ]);\n\n  const svg = await satori(`;
  source = replaceExactly(
    source,
    fontLoadEnd,
    `  ]);\n  const [cjkRegularData, cjkBoldData] = await Promise.all([\n    fetch(experimental_getFontFileURL(cjkRegularFontPath, ${routeUrl})).then(\n      res => res.arrayBuffer()\n    ),\n    fetch(experimental_getFontFileURL(cjkBoldFontPath, ${routeUrl})).then(res =>\n      res.arrayBuffer()\n    ),\n  ]);\n\n  const svg = await satori(`,
    "OG font loading block",
    path,
  );

  const rootStyle = `          display: "flex",\n          alignItems: "center",\n          justifyContent: "center",`;
  const rootStyleWithFont = `${rootStyle}\n          fontFamily: "Google Sans Code, Noto Sans SC",`;
  if (source.includes(`${rootStyle}\n          fontFamily: "Google Sans Code",`)) {
    source = replaceExactly(
      source,
      `${rootStyle}\n          fontFamily: "Google Sans Code",`,
      rootStyleWithFont,
      "OG root font family",
      path,
    );
  } else {
    source = replaceExactly(
      source,
      rootStyle,
      rootStyleWithFont,
      "OG root style",
      path,
    );
  }

  const fontListEnd = `        {\n          name: "Google Sans Code",\n          data: boldData,\n          weight: 700,\n          style: "normal",\n        },\n      ],`;
  const fontListWithCjk = `        {\n          name: "Google Sans Code",\n          data: boldData,\n          weight: 700,\n          style: "normal",\n        },\n        {\n          name: "Noto Sans SC",\n          data: cjkRegularData,\n          weight: 400,\n          style: "normal",\n        },\n        {\n          name: "Noto Sans SC",\n          data: cjkBoldData,\n          weight: 700,\n          style: "normal",\n        },\n      ],`;
  source = replaceExactly(
    source,
    fontListEnd,
    fontListWithCjk,
    "OG font list",
    path,
  );

  await writeFile(path, source);
}

async function addOgCacheVersion(path) {
  let source = await readFile(path, "utf8");
  const ogImageAssignment = '  ogImageUrl = `${postUrl}/index.png`;';
  const versionedOgImageAssignment =
    '  ogImageUrl = `${postUrl}/index.png?v=${import.meta.env.PUBLIC_OG_IMAGE_VERSION ?? "local"}`;';
  source = replaceExactly(
    source,
    ogImageAssignment,
    versionedOgImageAssignment,
    "dynamic OG image assignment",
    path,
  );
  await writeFile(path, source);
}

async function customizeSearch(path) {
  const source = await readFile(path, "utf8");
  const scripts = [...source.matchAll(/<script>[\s\S]*?<\/script>/g)];
  if (scripts.length !== 1 || !scripts[0][0].includes("new PagefindUI(")) {
    throw new Error(`Expected the Pagefind search controller in ${path}`);
  }
  const controller = await readFile(new URL("../astro/search.ts", import.meta.url), "utf8");
  const customized = source.replace(scripts[0][0], () => `<script>\n${controller}</script>`);
  // Results mix Latin and CJK. Use installed faces to avoid resolving the web
  // font's missing glyphs during the first result layout on a fresh visit.
  const style = `<style is:global>
  #pagefind-search .pagefind-ui__results-area {
    font-family: ui-monospace, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace;
  }`;
  await writeFile(path, replaceExactly(customized, "<style is:global>", style, "search styles", path));
}

async function hideDuplicateCardDescription(path) {
  const source = await readFile(path, "utf8");
  const customized = replaceExactly(
    source,
    "<p>{description}</p>",
    "{description.trim() !== title.trim() && <p>{description}</p>}",
    "post card description",
    path,
  );
  await writeFile(path, customized);
}

await mkdir(ogFontTargetDir, { recursive: true });
await Promise.all([
  copyFile(
    `${ogFontSourceDir}/NotoSansCJKsc-Regular.otf`,
    `${ogFontTargetDir}/NotoSansCJKsc-Regular.otf`,
  ),
  copyFile(
    `${ogFontSourceDir}/NotoSansCJKsc-Bold.otf`,
    `${ogFontTargetDir}/NotoSansCJKsc-Bold.otf`,
  ),
]);
await addCjkFontConfig(astroConfigPath);
await addOgCacheVersion(postPagePath);
await Promise.all([
  hideDuplicateCardDescription(cardPath),
  customizeSearch(searchPagePath),
  sortPostsByPublishDate(homePagePath),
  sortPostsByPublishDate(postsIndexPath),
  sortTopPostsByPublishDate(tagPagePath),
  addCjkOgFont(postOgPath, "url"),
  addCjkOgFont(siteOgPath, "context.url"),
]);
