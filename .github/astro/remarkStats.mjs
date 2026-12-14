// Count CJK characters individually, including when adjacent to Latin words.
function countWords(text) {
  const words = text
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+/gi, " ")
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, " $& ")
    .match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu);
  return words?.length ?? 0;
}

// Keep the Markdown body of each comment intact, including quotes and lists.
function formatComments(nodes, comments) {
  let end = nodes.length;
  const last = nodes.at(-1);
  if (last?.type === "html" && last.value.includes('class="add-comment-btn"')) end--;
  // Work backwards so replacing a comment preserves all preceding offsets.
  for (const { index, date } of comments.toReversed()) {
    const author = nodes[index];
    const time = {
      type: "commentDate",
      data: { hName: "time", hProperties: { dateTime: date } },
      children: [{ type: "text", value: date }],
    };
    const header = {
      type: "commentHeader",
      data: { hName: "header" },
      children: [author, time],
    };
    nodes.splice(index, end - index, {
      type: "comment",
      data: { hName: "div", hProperties: { className: ["post-comment"] } },
      children: [header, ...nodes.slice(index + 2, end)],
    });
    end = index;
  }
}

// Read the original Markdown offsets before remark-breaks or syntax highlighting.
// Only text nodes contribute, so code, image alt text and link targets are skipped.
export function remarkStats() {
  return (tree, file) => {
    const source = String(file);
    const comments = [];
    tree.children.forEach((node, index, nodes) => {
      if (node.type !== "heading" || node.depth !== 3) return;
      const meta = nodes[index + 1];
      if (meta?.type !== "paragraph") return;
      const line = source.slice(meta.position.start.offset, meta.position.end.offset);
      const match = line.match(/^\[View comment\]\([^)]+\) · (\d{4}-\d{2}-\d{2})$/);
      if (match) comments.push({ index, date: match[1], start: node.position.start.offset });
    });
    const article = source.slice(0, comments[0]?.start);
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
    formatComments(tree.children, comments);
  };
}
