// Build-time rehype plugin: eliminates runtime DOM mutations for heading links
// and adds keyboard support for the image lightbox.
export function rehypeOptimize() {
  return tree => {
    function walk(node, insideAnchor) {
      if (!node || typeof node !== "object") return;
      const isElement = node.type === "element";
      const tag = isElement ? node.tagName : "";
      const props = isElement ? (node.properties ??= {}) : null;

      // 1. Add build-time heading anchor links on h2..h6 with an id.
      if (isElement && /^h[2-6]$/.test(tag) && props.id && Array.isArray(node.children)) {
        const hasAnchor = node.children.some(
          c =>
            c.type === "element" &&
            c.tagName === "a" &&
            String(c.properties?.className ?? "").includes("heading-link")
        );
        if (!hasAnchor) {
          const existing = Array.isArray(props.className)
            ? props.className
            : props.className
              ? [String(props.className)]
              : [];
          if (!existing.includes("group")) existing.push("group");
          props.className = existing;

          node.children.push({
            type: "element",
            tagName: "a",
            properties: {
              className: [
                "heading-link",
                "ms-2",
                "no-underline",
                "opacity-75",
                "md:opacity-0",
                "md:group-hover:opacity-100",
                "md:focus:opacity-100",
              ],
              href: `#${props.id}`,
            },
            children: [
              {
                type: "element",
                tagName: "span",
                properties: { ariaHidden: "true" },
                children: [{ type: "text", value: "#" }],
              },
            ],
          });
        }
      }

      // 2. Linked images already have their own keyboard action.
      if (isElement && tag === "img" && !insideAnchor) {
        props.role = "button";
        props.tabIndex = 0;
        props["aria-haspopup"] = "dialog";
        const alt = typeof props.alt === "string" ? props.alt.trim() : "";
        props["aria-label"] = alt ? `Zoom image: ${alt}` : "Zoom image";
      }

      if (Array.isArray(node.children)) {
        const nextInsideAnchor = insideAnchor || (isElement && tag === "a");
        for (const child of node.children) {
          walk(child, nextInsideAnchor);
        }
      }
    }

    walk(tree, false);
  };
}
