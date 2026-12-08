from yihong0618_blog.render import clean, make_parser


def test_html_becomes_markdown():
    src = (
        '<img width="9" alt="Shot" src="https://x/a.png">\n'
        "<details>\n<summary>更多</summary>\n\nhidden *text*\n</details>\n"
        '<a href="https://e.com">site</a> H<sub>2</sub>O <code>x</code><br>end'
    )
    out = clean(src)
    assert "![Shot](https://x/a.png)" in out
    assert "**▸ 更多**" in out and "hidden *text*" in out
    assert "<details>" not in out and "</details>" not in out
    assert "[site](https://e.com)" in out
    assert "H2O" in out and "`x`" in out and "<br>" not in out


def test_code_is_left_alone():
    src = "```html\n<img src=a.png>\n```\nuse `<br>` here <br>\n~~~\n<div>\n~~~\n"
    out = clean(src)
    assert "```html\n<img src=a.png>\n```" in out
    assert "use `<br>` here " in out
    assert "~~~\n<div>\n~~~" in out


def test_img_without_src_is_dropped_and_plain_text_untouched():
    assert clean("<img alt=x>") == ""
    text = "no html at all ```"
    assert clean(text) is text


def test_fences_without_language_default_to_text():
    tokens = make_parser().parse("```\ncode\n```\n\n```python\nx\n```\n")
    infos = [t.info for t in tokens if t.type == "fence"]
    assert infos == ["text", "python"]
