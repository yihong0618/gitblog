"""The Textual TUI."""

from __future__ import annotations

import asyncio
import re
import time

from rich.style import Style
from rich.text import Text
from textual import on
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical, VerticalScroll
from textual.timer import Timer
from textual.widgets import Footer, Input, Markdown, OptionList, Static
from textual.widgets.option_list import Option

from .github import (
    Blog,
    Comment,
    GitHubError,
    Post,
    RateLimitError,
    same_author,
    submit,
)
from .render import clean, comments_markdown, make_parser

RENDER_DELAY = 0.05  # coalesce key repeat while moving through the list
SEARCH_DELAY = 0.12
COMMENTS_DWELL = 0.35  # only fetch comments for posts the reader stops on


class PostList(OptionList):
    BINDINGS = [
        Binding("j", "cursor_down", show=False),
        Binding("k", "cursor_up", show=False),
        Binding("g", "first", show=False),
        Binding("G", "last", show=False),
    ]


class Reader(VerticalScroll):
    BINDINGS = [
        Binding("j", "scroll_down", show=False),
        Binding("k", "scroll_up", show=False),
        Binding("space", "page_down", show=False),
        Binding("b", "page_up", show=False),
        Binding("g", "scroll_home", show=False),
        Binding("G", "scroll_end", show=False),
    ]


class SearchInput(Input):
    BINDINGS = [Binding("down", "app.focus_list", show=False)]


def _label_style(hex_color: str) -> Style:
    if len(hex_color) != 6:
        return Style(reverse=True)
    r, g, b = (int(hex_color[i : i + 2], 16) for i in (0, 2, 4))
    dark_text = r * 0.299 + g * 0.587 + b * 0.114 > 150
    return Style(bgcolor=f"#{hex_color}", color="#000000" if dark_text else "#ffffff")


class BlogApp(App):
    CSS = """
    #main { height: 1fr; }
    #sidebar {
        width: 38%;
        min-width: 30;
        max-width: 64;
        border-right: vkey $foreground 15%;
    }
    #sidebar.hidden { display: none; }
    #brand { height: 1; padding: 0 1; color: $accent; text-style: bold; }
    #search { border: none; height: 1; padding: 0 1; margin: 1 0 0 0; }
    #search:focus { background: $boost; }
    #posts {
        height: 1fr;
        border: none;
        margin-top: 1;
        text-wrap: nowrap;
        text-overflow: ellipsis;
    }
    #posts:focus { border: none; }
    #status { height: 1; padding: 0 1; color: $text-muted; }
    #reader { width: 1fr; padding: 0 2; }
    #meta { padding: 1 0 0 0; margin-bottom: 1; }
    #body { margin: 0; padding: 0; }
    #note { color: $text-muted; padding: 0 0 1 0; }
    """

    BINDINGS = [
        Binding("slash", "focus_search", "搜索"),
        Binding("o", "open_browser", "浏览器"),
        Binding("c", "toggle_comments", "全部评论"),
        Binding("t", "toggle_sidebar", "列表"),
        Binding("r", "refresh", "刷新"),
        Binding("ctrl+r", "refresh(True)", "全量同步", show=False),
        Binding("n", "move(1)", "下一篇", show=False),
        Binding("p", "move(-1)", "上一篇", show=False),
        Binding("escape", "back", "返回", show=False),
        Binding("q", "quit", "退出"),
    ]

    def __init__(
        self,
        blog: Blog,
        *,
        offline: bool = False,
        full_sync: bool = False,
        open_number: int | None = None,
    ) -> None:
        super().__init__()
        self.blog = blog
        self.offline = offline
        self._full_sync = full_sync
        self._pending_open = open_number
        self.title = blog.repo

        self._ordered: list[Post] = []
        self._title_lc: dict[int, str] = {}
        self._haystack: dict[int, str] = {}
        self._author_lc: dict[int, str] = {}
        self._query = ""
        self._visible: list[int] = []

        self._current: int | None = None
        self._wanted: tuple | None = None
        self._shown: tuple | None = None
        self._rendering = False
        self._render_timer: Timer | None = None
        self._search_timer: Timer | None = None

        self.show_all_comments = False
        self._comments: dict[int, tuple[str, list[Comment]]] = {}
        self._comments_loading: set = set()
        self._rate_limited_until = 0.0

        self._syncing = False
        self._sync_note = ""

    # ---- layout ----------------------------------------------------------

    def compose(self) -> ComposeResult:
        with Horizontal(id="main"):
            with Vertical(id="sidebar"):
                yield Static(self._brand(), id="brand")
                yield SearchInput(placeholder="/ 搜索  #标签  @作者", id="search")
                yield PostList(id="posts")
                yield Static(id="status")
            with Reader(id="reader"):
                yield Static(id="meta")
                yield Markdown(id="body", parser_factory=make_parser, open_links=False)
                yield Static(id="note")
        yield Footer()

    def _brand(self) -> Text:
        text = Text(f"✦ {self.blog.repo}")
        if self.blog.multi_author:
            text.append(" · 所有人", style="not bold")
        elif self.blog.author and self.blog.author.lower() != self.blog.owner.lower():
            text.append(f" · @{self.blog.author}", style="not bold")
        return text

    def on_mount(self) -> None:
        self.query_one(
            PostList
        ).focus()  # before _rebuild_list, which may focus the reader
        self._index_posts()
        self._rebuild_list()
        if not self.blog.posts:
            self.query_one("#meta", Static).update(
                "还没有缓存，加载中…"
                if not self.offline
                else "离线模式下没有缓存，去掉 --offline 再试"
            )
        if not self.offline:
            self.action_refresh(self._full_sync)
        else:
            self._sync_note = "离线"
            self._update_status()
            self._check_pending_open()

    def _check_pending_open(self) -> None:
        number = self._pending_open
        if number is None or number in self.blog.posts:
            return
        if self.offline:
            self.notify(f"缓存里没有 #{number}", severity="warning")
            self._pending_open = None
        else:  # closed, too old for --limit, or by someone else: fetch just it
            self.run_worker(self._open_single(number), group="single")

    async def _open_single(self, number: int) -> None:
        try:
            post = await asyncio.wrap_future(submit(self.blog.fetch_issue, number))
        except GitHubError as exc:
            self._pending_open = None
            self.notify(str(exc), severity="warning", markup=False)
            return
        self.blog.posts[number] = post
        self._index_posts()
        self._rebuild_list()

    # ---- list & search ---------------------------------------------------

    def _index_posts(self) -> None:
        self._ordered = self.blog.ordered()
        self._title_lc = {}
        self._haystack = {}
        self._author_lc = {}
        for p in self._ordered:
            n = p["number"]
            title = f"{p['title']} {n}".lower()
            self._title_lc[n] = title
            self._haystack[n] = "\n".join(
                (title, " ".join(p["labels"]).lower(), p["body"].lower())
            )
            self._author_lc[n] = p.get("author", "").lower()

    def _matches(self) -> list[Post]:
        tokens = self._query.lower().split()
        if not tokens:
            return self._ordered

        def prefixed(mark: str) -> list[str]:
            return [t[1:] for t in tokens if t.startswith(mark) and len(t) > 1]

        labels, authors = prefixed("#"), prefixed("@")
        words = [t for t in tokens if not (t[0] in "#@" and len(t) > 1)]
        in_title: list[Post] = []
        in_body: list[Post] = []
        for p in self._ordered:
            n = p["number"]
            if labels and not all(
                lt == str(n) or any(lt in label.lower() for label in p["labels"])
                for lt in labels
            ):
                continue
            if authors and not any(a in self._author_lc[n] for a in authors):
                continue
            if all(w in self._title_lc[n] for w in words):
                in_title.append(p)
            elif all(w in self._haystack[n] for w in words):
                in_body.append(p)
        return in_title + in_body

    def _prompt(self, post: Post) -> Text:
        text = Text(no_wrap=True, overflow="ellipsis")
        text.append(post["created_at"][:10], style="dim")
        text.append("  ")
        if "Top" in post["labels"]:
            text.append("★ ", style="bold yellow")
        text.append(post["title"])
        if self.blog.multi_author:
            text.append(f"  @{post.get('author', '')}", style="dim")
        return text

    def _rebuild_list(self) -> None:
        posts = self._matches()
        self._visible = [p["number"] for p in posts]
        option_list = self.query_one(PostList)
        keep = (
            self._pending_open
            if self._pending_open in self.blog.posts
            else self._current
        )
        with self.batch_update():
            option_list.clear_options()
            option_list.add_options(
                Option(self._prompt(p), id=str(p["number"])) for p in posts
            )
            if keep in self._visible:
                option_list.highlighted = self._visible.index(keep)
            elif posts:
                option_list.highlighted = 0
        if self._pending_open is not None and self._pending_open in self._visible:
            self._pending_open = None
            self.query_one(Reader).focus()
        self._update_status()

    def _update_status(self) -> None:
        total = len(self.blog.posts)
        shown = len(self._visible)
        count = f"{shown}/{total} 篇" if shown != total else f"{total} 篇"
        note = "同步中…" if self._syncing else self._sync_note
        self.query_one("#status", Static).update(
            Text(f"{count} · {note}" if note else count)
        )

    @on(Input.Changed, "#search")
    def _search_changed(self, event: Input.Changed) -> None:
        if self._search_timer is not None:
            self._search_timer.stop()

        def apply() -> None:
            self._query = event.value
            self._rebuild_list()

        self._search_timer = self.set_timer(SEARCH_DELAY, apply)

    @on(Input.Submitted, "#search")
    def _search_submitted(self) -> None:
        self.action_focus_list()

    @on(OptionList.OptionHighlighted, "#posts")
    def _highlighted(self, event: OptionList.OptionHighlighted) -> None:
        if event.option.id is not None:
            self._current = int(event.option.id)
            self._request_render()

    @on(OptionList.OptionSelected, "#posts")
    def _selected(self, event: OptionList.OptionSelected) -> None:
        self.query_one(Reader).focus()

    # ---- reading ---------------------------------------------------------

    def _comments_for(self, post: Post) -> list[Comment] | None:
        cached = self._comments.get(post["number"])
        if cached is not None and cached[0] == post["updated_at"]:
            return cached[1]
        items = self.blog.cached_comments(post)
        if items is not None:
            self._comments[post["number"]] = (post["updated_at"], items)
        return items

    def _request_render(self, immediate: bool = False) -> None:
        if self._render_timer is not None:
            self._render_timer.stop()
        if immediate:
            self._kick_render()
        else:
            self._render_timer = self.set_timer(RENDER_DELAY, self._kick_render)

    def _kick_render(self) -> None:
        if not self._rendering:
            self.run_worker(self._render_loop(), group="render")

    def _target(self) -> tuple | None:
        post = self.blog.posts.get(self._current) if self._current is not None else None
        if post is None:
            return None
        comments = self._comments_for(post)
        return (
            post["number"],
            post["updated_at"],
            self.show_all_comments,
            comments is not None,
        )

    async def _render_loop(self) -> None:
        # Markdown.update() is serialised by a lock, so instead of queueing a
        # render per keypress we always render the *latest* selection.
        self._rendering = True
        try:
            while True:
                target = self._target()
                if target is None or target == self._shown:
                    return
                await self._render(target)
        finally:
            self._rendering = False

    async def _render(self, target: tuple) -> None:
        number, _, _show_all, _ = target
        post = self.blog.posts[number]
        comments = self._comments_for(post)
        previous = self._shown
        same_post = previous is not None and previous[:3] == target[:3]
        body = self.query_one("#body", Markdown)

        self._show_meta(post, comments)
        self._show_note(post, comments)
        visible_comments = self._visible_comments(post, comments)
        if same_post and previous is not None and not previous[3]:
            # Only the comments arrived: append instead of re-rendering the post.
            if visible_comments:
                await body.append(comments_markdown(visible_comments))
        else:
            text = clean(post["body"]) or "*（没有正文）*"
            if visible_comments:
                text += comments_markdown(visible_comments)
            await body.update(text)
            if previous is None or previous[0] != number:
                self.query_one(Reader).scroll_home(animate=False)
        self._shown = target
        if comments is None:
            self._schedule_comments(number)

    def _visible_comments(
        self, post: Post, comments: list[Comment] | None
    ) -> list[Comment]:
        """All comments, or only the post author's (they continue the post)."""
        if not comments:
            return []
        if self.show_all_comments:
            return comments
        op = (post.get("author") or self.blog.owner).lower()
        return [c for c in comments if c["author"].lower() == op]

    def _show_meta(self, post: Post, comments: list[Comment] | None) -> None:
        meta = Text()
        meta.append(post["title"], style="bold")
        meta.append("\n")
        meta.append(
            f"@{post.get('author', '')}  {post['created_at'][:10]}  #{post['number']}",
            style="dim",
        )
        for label in post["labels"]:
            meta.append("  ")
            meta.append(
                f" {label} ", style=_label_style(self.blog.label_colors.get(label, ""))
            )
        # GitHub's counter includes deleted comments; trust the real list once loaded
        count = post["comments"] if comments is None else len(comments)
        if count:
            meta.append(f"  {count} 条评论", style="dim")
        self.query_one("#meta", Static).update(meta)

    def _show_note(self, post: Post, comments: list[Comment] | None) -> None:
        note = self.query_one("#note", Static)
        total = post["comments"]
        if not total:
            note.update("")
        elif comments is None:
            if post["number"] in self._comments_loading:
                note.update(f"\n{total} 条评论加载中…")
            elif self.offline:
                note.update(f"\n{total} 条评论（离线，未缓存）")
            else:
                note.update(f"\n{total} 条评论 · 按 r 加载")
        elif self.show_all_comments:
            note.update(f"\n已显示全部 {len(comments)} 条评论 · c 只看作者")
        else:
            mine = len(self._visible_comments(post, comments))
            others = len(comments) - mine
            note.update(f"\n另有 {others} 条他人评论 · c 显示全部" if others else "")

    def _schedule_comments(self, number: int, explicit: bool = False) -> None:
        if self.offline or number in self._comments_loading:
            return
        if not explicit and time.time() < self._rate_limited_until:
            return

        def start() -> None:
            if number == self._current and number not in self._comments_loading:
                self.run_worker(self._load_comments(number), group="comments")

        if explicit:
            start()
        else:
            self.set_timer(COMMENTS_DWELL, start)

    async def _load_comments(self, number: int) -> None:
        post = self.blog.posts.get(number)
        if post is None:
            return
        self._comments_loading.add(number)
        if number == self._current:
            self._show_note(post, None)
        # No UI work in `finally`: on quit the worker is cancelled while the
        # widgets are already gone.
        try:
            items: list[Comment] | None = await asyncio.wrap_future(
                submit(self.blog.fetch_comments, post)
            )
        except RateLimitError as exc:
            self._rate_limited_until = float(exc.reset or time.time() + 600)
            self.notify(str(exc), severity="warning", timeout=8, markup=False)
            items = None
        except GitHubError as exc:
            self.notify(str(exc), severity="warning", markup=False)
            items = None
        finally:
            self._comments_loading.discard(number)
        if items is None:
            if number == self._current:
                self._show_note(post, self._comments_for(post))
            return
        self._comments[number] = (post["updated_at"], items)
        if number == self._current:
            self._request_render(immediate=True)

    # ---- sync ------------------------------------------------------------

    async def _sync(self, full: bool) -> None:
        self._syncing = True
        self._update_status()

        def progress(posts: dict[int, Post]) -> None:
            self.call_from_thread(self._show_partial, posts)

        try:
            result = await asyncio.wrap_future(submit(self.blog.fetch, full, progress))
        except GitHubError as exc:
            self._syncing = False
            if isinstance(exc, RateLimitError):
                self._rate_limited_until = float(exc.reset or time.time() + 600)
            self._sync_note = "同步失败，显示缓存" if self.blog.posts else "同步失败"
            self._update_status()
            self.notify(
                str(exc),
                severity="warning" if self.blog.posts else "error",
                timeout=10,
                markup=False,
            )
            if not self.blog.posts:
                self.query_one("#meta", Static).update(Text(f"加载失败：{exc}"))
            self._check_pending_open()
            return
        finally:
            self._syncing = False

        author_before = self.blog.author
        self.blog.apply(result)
        submit(self.blog.write, self.blog.snapshot())
        if not same_author(author_before, self.blog.author):
            self.query_one("#brand", Static).update(self._brand())
            if self.blog.multi_author:
                self.notify(
                    f"{self.blog.owner} 自己没有发过 issue，改为显示所有人的",
                    timeout=6,
                    markup=False,
                )
            self._index_posts()
            self._rebuild_list()
        self._sync_note = f"已同步 {time.strftime('%H:%M')}"
        self._check_pending_open()
        if (
            result.changed
            or result.removed
            or len(self._ordered) != len(self.blog.posts)
        ):
            self._index_posts()
            self._rebuild_list()
            if result.changed and not result.full:
                self.notify(f"{len(result.changed)} 篇有更新", timeout=3)
            self._request_render(immediate=True)
        else:
            self._update_status()

    def _show_partial(self, posts: dict[int, Post]) -> None:
        if self.blog.posts:
            return
        self.blog.posts = posts
        self._index_posts()
        self._rebuild_list()

    # ---- actions ---------------------------------------------------------

    def action_refresh(self, full: bool = False) -> None:
        if self.offline:
            self.notify("离线模式")
            return
        if self._current is not None:
            self._comments.pop(self._current, None)
            post = self.blog.posts.get(self._current)
            if post is not None and post["comments"] and self._shown is not None:
                self._schedule_comments(self._current, explicit=True)
        if not self._syncing:
            self.run_worker(self._sync(full), group="sync")

    def action_focus_search(self) -> None:
        sidebar = self.query_one("#sidebar")
        sidebar.remove_class("hidden")
        self.query_one(SearchInput).focus()

    def action_focus_list(self) -> None:
        self.query_one("#sidebar").remove_class("hidden")
        self.query_one(PostList).focus()

    def action_back(self) -> None:
        search = self.query_one(SearchInput)
        if search.has_focus and search.value:
            search.value = ""
            return
        self.action_focus_list()

    def action_toggle_sidebar(self) -> None:
        sidebar = self.query_one("#sidebar")
        sidebar.toggle_class("hidden")
        if sidebar.has_class("hidden"):
            self.query_one(Reader).focus()
        else:
            self.query_one(PostList).focus()

    def action_toggle_comments(self) -> None:
        self.show_all_comments = not self.show_all_comments
        self.notify(
            "显示全部评论" if self.show_all_comments else "只看作者的评论", timeout=2
        )
        self._request_render(immediate=True)

    def action_move(self, delta: int) -> None:
        option_list = self.query_one(PostList)
        if option_list.highlighted is None or not self._visible:
            return
        option_list.highlighted = max(
            0, min(len(self._visible) - 1, option_list.highlighted + delta)
        )

    def action_open_browser(self) -> None:
        post = self.blog.posts.get(self._current) if self._current is not None else None
        if post is not None:
            self.open_url(post["url"])

    def goto(self, number: int) -> None:
        if number not in self._visible:
            self.query_one(SearchInput).value = ""
            self._query = ""
            self._rebuild_list()
        self.query_one(PostList).highlighted = self._visible.index(number)
        self.query_one(Reader).focus()

    @on(Markdown.LinkClicked)
    def _link_clicked(self, event: Markdown.LinkClicked) -> None:
        href = event.href
        m = re.match(
            rf"https?://github\.com/{re.escape(self.blog.repo)}/issues/(\d+)/?(?:[#?].*)?$",
            href,
            re.IGNORECASE,
        )
        if m and int(m.group(1)) in self.blog.posts:
            self.goto(int(m.group(1)))
        else:
            self.open_url(href)
