// Count CJK characters individually, including when adjacent to Latin words.
function countWords(text) {
  const words = text
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+/gi, " ")
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, " $& ")
    .match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu);
  return words?.length ?? 0;
}

// Read the original Markdown offsets before remark-breaks or syntax highlighting.
// Only text nodes contribute, so code, image alt text and link targets are skipped.
export function remarkStats() {
  return (tree, file) => {
    const [article, ...comments] = String(file).split(
      /^### [^\n]*\n\n\[View comment\]\([^)]+\) · \d{4}-\d{2}-\d{2}$/m
    );
    // isite appends the issue's reactions before the comments and Add comment link.
    const body = article.replace(/\n<div class="not-prose mt-8">\s*<a [^>]*class="add-comment-btn">Add comment<\/a>\s*<\/div>\s*$/, "");
    const summary = body.match(/(?:^|\n)## Reactions\n\n(\S+ \d+(?: · \S+ \d+)*)\s*$/);
    const end = summary?.index ?? body.length;
    const reactions = (summary?.[1].match(/\d+/g) ?? []).reduce(
      (total, count) => total + Number(count), 0
    );

    let words = 0;
    function visit(node) {
      if (node.position?.start.offset >= end) return;
      if (node.type === "text") words += countWords(node.value);
      node.children?.forEach(visit);
    }
    visit(tree);
    file.data.astro.frontmatter.stats = { words, comments: comments.length, reactions };
  };
}
