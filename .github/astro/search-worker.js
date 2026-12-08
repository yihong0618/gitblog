// Runs inside Pagefind's dedicated worker. Only the worker's fetch is replaced.
function createSearchFetch(bootstrap, offsets) {
  const base = new URL("./", self.location.href);
  let pack;
  if (typeof DecompressionStream !== "undefined") {
    self.fetch(new URL("search.bin", base), { priority: "low" })
      .then(response => {
        if (response.ok) {
          return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        }
      })
      .then(buffer => { pack = buffer; })
      .catch(() => {}); // Cold queries can always use the individual Pagefind files.
  }

  return async (input, options) => {
    const url = new URL(input, base);
    if (!url.href.startsWith(base.href)) return self.fetch(input, options);
    const key = url.pathname.slice(base.pathname.length);

    let bytes;
    if (Object.hasOwn(bootstrap, key)) {
      const encoded = bootstrap[key];
      bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded)
        : Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    } else if (pack && Object.hasOwn(offsets, key)) {
      const [start, length] = offsets[key];
      bytes = new Uint8Array(pack, start, length);
    } else {
      return self.fetch(input, options);
    }

    return new Response(bytes);
  };
}
