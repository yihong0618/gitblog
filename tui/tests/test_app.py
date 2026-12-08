import asyncio
import threading

from textual.widgets import Input, Markdown

from yihong0618_blog.app import BlogApp, Reader
from yihong0618_blog.github import Blog


def post(number, title, body="", labels=(), comments=0, day=1):
    return {
        "number": number,
        "title": title,
        "body": body,
        "created_at": f"2024-01-{day:02d}T00:00:00Z",
        "updated_at": f"2024-01-{day:02d}T00:00:00Z",
        "labels": list(labels),
        "comments": comments,
        "url": f"https://github.com/me/blog/issues/{number}",
    }


class SlowBlog(Blog):
    """Offline blog whose comment fetch blocks until released."""

    release = threading.Event()

    def fetch_comments(self, p):
        self.release.wait(5)
        return [
            {"author": "me", "body": "my note", "created_at": "2024-02-01", "url": ""}
        ]


def make_app(tmp_path, offline=True, **kwargs):
    blog = SlowBlog("me/blog", cache_root=tmp_path)
    blog.posts = {
        1: post(1, "Hello world", "first body", day=1),
        2: post(
            2, "Python 笔记", "see https://github.com/me/blog/issues/1", ["技术"], day=2
        ),
        3: post(3, "日记 one", "```\nplain\n```", ["日记"], comments=2, day=3),
    }
    return BlogApp(blog, offline=offline, **kwargs)


async def settle(pilot, app):
    for _ in range(200):
        await pilot.pause(0.02)
        if not app._rendering and app._shown and app._shown[0] == app._current:
            return


async def test_browse_search_and_links(tmp_path):
    app = make_app(tmp_path)
    async with app.run_test(size=(100, 30)) as pilot:
        await settle(pilot, app)
        assert app._visible == [3, 2, 1]  # newest first
        assert app._shown[0] == 3

        await pilot.press("j")
        await settle(pilot, app)
        assert app._shown[0] == 2

        await pilot.press("slash", *"#技术")
        await pilot.pause(0.3)
        assert app._visible == [2]
        await pilot.press("escape")
        await pilot.pause(0.3)
        assert app._visible == [3, 2, 1]

        await pilot.press("escape", "enter")
        assert isinstance(app.focused, Reader)

        body = app.query_one("#body", Markdown)
        body.post_message(
            Markdown.LinkClicked(body, "https://github.com/me/blog/issues/1")
        )
        await settle(pilot, app)
        assert app._shown[0] == 1


async def test_open_number_and_body_search(tmp_path):
    app = make_app(tmp_path, open_number=1)
    async with app.run_test(size=(100, 30)) as pilot:
        await settle(pilot, app)
        assert app._shown[0] == 1
        assert isinstance(app.focused, Reader)  # opened straight into the post
        app.query_one(Input).value = "first"
        await pilot.pause(0.3)
        assert app._visible == [1]


async def test_comments_append_and_quit_while_loading(tmp_path):
    SlowBlog.release.set()
    app = make_app(tmp_path, offline=False)
    app.action_refresh = lambda full=False: None  # no network sync in tests
    async with app.run_test(size=(100, 30)) as pilot:
        await settle(pilot, app)
        for _ in range(100):
            await pilot.pause(0.02)
            if app._shown and app._shown[3]:
                break
        assert "my note" in app.query_one("#body", Markdown).source

    SlowBlog.release.clear()
    app = make_app(tmp_path / "other", offline=False)
    app.action_refresh = lambda full=False: None
    async with app.run_test(size=(100, 30)) as pilot:
        await settle(pilot, app)
        await pilot.pause(0.5)  # comment fetch is now blocked in a thread
        assert 3 in app._comments_loading
        await pilot.press("q")  # must not raise from the cancelled worker
    SlowBlog.release.set()
    await asyncio.sleep(0)


async def test_multi_author_list_and_author_search(tmp_path):
    blog = Blog("o/r", author="all", cache_root=tmp_path)
    blog.posts = {
        1: dict(post(1, "from alice", day=1), author="alice"),
        2: dict(post(2, "from bob", day=2), author="bob"),
    }
    app = BlogApp(blog, offline=True)
    async with app.run_test(size=(100, 30)) as pilot:
        await settle(pilot, app)
        assert "所有人" in str(app.query_one("#brand").render())
        assert "@bob" in app._prompt(blog.posts[2]).plain
        app.query_one(Input).value = "@ali"
        await pilot.pause(0.3)
        assert app._visible == [1]


async def test_open_number_outside_list_is_fetched(tmp_path):
    app = make_app(tmp_path, offline=False, open_number=42)
    app.blog.fetch = lambda full=False, on_progress=None: (_ for _ in ()).throw(
        __import__("yihong0618_blog.github").github.GitHubError("offline test")
    )
    app.blog.fetch_issue = lambda n: dict(post(n, "old closed post", day=9), author="x")
    async with app.run_test(size=(100, 30)) as pilot:
        await settle(pilot, app)
        for _ in range(100):
            await pilot.pause(0.02)
            if app._shown and app._shown[0] == 42:
                break
        assert app._shown[0] == 42
        assert isinstance(app.focused, Reader)
