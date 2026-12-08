"""Turn GitHub-flavoured issue Markdown into something Textual renders well."""

from __future__ import annotations

import re
from collections.abc import Iterable

from markdown_it import MarkdownIt

_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")
_INLINE_CODE = re.compile(r"(`+)(?:(?!\1).)+?\1")

_ATTR = r"""\b{}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"""
_SRC = re.compile(_ATTR.format("src"), re.IGNORECASE)
_ALT = re.compile(_ATTR.format("alt"), re.IGNORECASE)
_HREF = re.compile(_ATTR.format("href"), re.IGNORECASE)

_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)
_MEDIA = re.compile(r"<(?:img|video|source)\b[^>]*>", re.IGNORECASE)
_LINK = re.compile(r"<a\b([^>]*)>(.*?)</a\s*>", re.IGNORECASE | re.DOTALL)
_SUMMARY = re.compile(r"<summary\b[^>]*>(.*?)</summary\s*>", re.IGNORECASE | re.DOTALL)
_CODE = re.compile(r"<code>(.*?)</code>", re.IGNORECASE | re.DOTALL)
_BR = re.compile(r"<br\s*/?>", re.IGNORECASE)
_STRIP = re.compile(
    r"</?(?:details|summary|sub|sup|p|div|center|span|font|picture|video|u|small|big|ins|kbd)\b[^>]*>",
    re.IGNORECASE,
)


def _attr(pattern: re.Pattern[str], attrs: str) -> str:
    m = pattern.search(attrs)
    if not m:
        return ""
    return next(g for g in m.groups() if g is not None)


def _media(m: re.Match[str]) -> str:
    src = _attr(_SRC, m.group(0))
    if not src:
        return ""
    alt = _attr(_ALT, m.group(0)) or "image"
    return f"![{alt}]({src})"


def _link(m: re.Match[str]) -> str:
    href = _attr(_HREF, m.group(1))
    text = m.group(2).strip() or href
    return f"[{text}]({href})" if href else text


def _html_to_markdown(text: str) -> str:
    if "<" not in text:
        return text
    text = _COMMENT.sub("", text)
    text = _MEDIA.sub(_media, text)
    text = _LINK.sub(_link, text)
    text = _SUMMARY.sub(lambda m: f"\n**▸ {m.group(1).strip()}**\n", text)
    text = _CODE.sub(lambda m: f"`{m.group(1)}`", text)
    text = _BR.sub(" ", text)
    return _STRIP.sub("", text)


def _prose_chunks(markdown: str) -> Iterable[tuple[bool, str]]:
    """Split into (is_prose, chunk); fenced code blocks are left untouched."""
    buf: list[str] = []
    fence: str | None = None
    for line in markdown.splitlines(keepends=True):
        m = _FENCE.match(line)
        if fence is None:
            if m:
                if buf:
                    yield True, "".join(buf)
                buf = [line]
                fence = m.group(1)
            else:
                buf.append(line)
        else:
            buf.append(line)
            if (
                m
                and m.group(1)[0] == fence[0]
                and len(m.group(1)) >= len(fence)
                and not line.strip().strip(fence[0])
            ):
                yield False, "".join(buf)
                buf, fence = [], None
    if buf:
        yield fence is None, "".join(buf)


def clean(markdown: str) -> str:
    """Rewrite inline HTML (outside code) into Markdown Textual can show.

    Textual's Markdown widget drops raw HTML, which would lose ``<img>`` and
    everything inside ``<details>``.
    """
    if "<" not in markdown:
        return markdown
    out = []
    for prose, chunk in _prose_chunks(markdown):
        if not prose:
            out.append(chunk)
            continue
        pos = 0
        for m in _INLINE_CODE.finditer(chunk):
            out.append(_html_to_markdown(chunk[pos : m.start()]))
            out.append(m.group(0))
            pos = m.end()
        out.append(_html_to_markdown(chunk[pos:]))
    return "".join(out)


def _default_fence_language(state) -> None:  # type: ignore[no-untyped-def]
    # Without a language Textual asks Pygments to *guess* one, which tries
    # every lexer and can take >1s on a long post. Plain text is instant.
    for token in state.tokens:
        if token.type == "fence" and not token.info.strip():
            token.info = "text"


_parser: MarkdownIt | None = None


def make_parser() -> MarkdownIt:
    global _parser
    if _parser is None:
        parser = MarkdownIt("gfm-like")
        parser.core.ruler.push("default_fence_language", _default_fence_language)
        _parser = parser
    return _parser


def comments_markdown(comments: Iterable[dict]) -> str:
    parts = []
    for c in comments:
        head = f"**@{c['author']}** · {c['created_at'][:10]}"
        parts.append(f"\n\n---\n\n{head}\n\n{clean(c['body'])}")
    return "".join(parts)
