import json
import threading
import time

import pytest

from yihong0618_blog.github import Blog, NotFoundError


def issue(
    number,
    updated="2024-01-01T00:00:00Z",
    state="open",
    pr=False,
    comments=0,
    labels=(),
):
    item = {
        "number": number,
        "title": f"post {number}",
        "body": f"body {number}\r\nline",
        "created_at": f"2020-01-{number % 28 + 1:02d}T00:00:00Z",
        "updated_at": updated,
        "state": state,
        "comments": comments,
        "html_url": f"https://github.com/me/blog/issues/{number}",
        "labels": [{"name": name, "color": "ff0000"} for name in labels],
        "user": {"login": "me"},
    }
    if pr:
        item["pull_request"] = {}
    return item


class FakeClient:
    def __init__(self, routes):
        self.routes = routes
        self.calls = []
        self.lock = threading.Lock()

    def get(self, path, params=None):
        params = dict(params or {})
        with self.lock:
            self.calls.append((path, params))
        handler = self.routes.get(path)
        if handler is None:
            raise NotFoundError(path)
        return handler(params) if callable(handler) else handler


def make_blog(tmp_path, routes):
    client = FakeClient(routes)
    return Blog("me/blog", client=client, cache_root=tmp_path), client


def test_full_sync_fetches_pages_in_parallel_and_skips_prs(tmp_path):
    all_issues = [issue(n) for n in range(1, 251)] + [issue(999, pr=True)]

    def page(params):
        assert params["creator"] == "me" and params["state"] == "open"
        p = params["page"]
        return all_issues[(p - 1) * 100 : p * 100]

    blog, client = make_blog(
        tmp_path,
        {"/repos/me/blog": {"open_issues_count": 251}, "/repos/me/blog/issues": page},
    )
    progress = []
    result = blog.fetch(on_progress=lambda posts: progress.append(len(posts)))

    assert sorted(result.posts) == list(range(1, 251))
    assert result.full and result.since == "2024-01-01T00:00:00Z"
    assert progress == [100]  # first page shown before the rest arrive
    pages = sorted(p["page"] for path, p in client.calls if path.endswith("/issues"))
    assert pages == [1, 2, 3]
    assert result.posts[1]["body"] == "body 1\nline"  # CRLF normalised


def test_incremental_sync_upserts_and_removes_closed(tmp_path):
    blog, client = make_blog(tmp_path, {})
    blog.posts = {
        1: {"number": 1, "updated_at": "a"},
        2: {"number": 2, "updated_at": "a"},
    }
    blog.since = "2024-01-01T00:00:00Z"
    blog.full_synced_at = time.time()
    client.routes["/repos/me/blog/issues"] = [
        issue(2, updated="2024-02-01T00:00:00Z", state="closed"),
        issue(3, updated="2024-03-01T00:00:00Z", labels=["日记"]),
    ]

    result = blog.fetch()

    assert not result.full
    assert sorted(result.posts) == [1, 3]
    assert result.removed == {2} and result.changed == {3}
    assert result.since == "2024-03-01T00:00:00Z"
    assert result.label_colors == {"日记": "ff0000"}
    ((_path, params),) = client.calls
    assert params["since"] == "2024-01-01T00:00:00Z" and params["state"] == "all"
    assert blog.posts.keys() == {1, 2}  # fetch() never mutates; apply() does


def test_cache_roundtrip_and_weekly_full_sync(tmp_path):
    blog, client = make_blog(tmp_path, {})
    client.routes.update(
        {
            "/repos/me/blog": {"open_issues_count": 1},
            "/repos/me/blog/issues": [issue(7)],
        }
    )
    blog.apply(blog.fetch())
    blog.write(blog.snapshot())

    again, _ = make_blog(tmp_path, {})
    assert again.load()
    assert list(again.posts) == [7]
    assert not again.needs_full_sync()
    again.full_synced_at -= 8 * 24 * 3600
    assert again.needs_full_sync()

    other_author = Blog("me/blog", author="someone", client=client, cache_root=tmp_path)
    assert not other_author.load()


def test_comments_cache_is_invalidated_when_issue_changes(tmp_path):
    comments = [
        {
            "user": {"login": "me"},
            "body": "hi\r\n",
            "created_at": "2024",
            "html_url": "u",
        }
    ]
    blog, _client = make_blog(tmp_path, {"/repos/me/blog/issues/5/comments": comments})
    post = {"number": 5, "updated_at": "v1", "comments": 1}

    assert blog.cached_comments(post) is None
    items = blog.fetch_comments(post)
    assert items == [{"author": "me", "body": "hi\n", "created_at": "2024", "url": "u"}]
    assert blog.cached_comments(post) == items
    assert blog.cached_comments(dict(post, updated_at="v2")) is None
    assert blog.cached_comments({"number": 6, "updated_at": "x", "comments": 0}) == []


def test_corrupt_cache_is_ignored(tmp_path):
    blog, _ = make_blog(tmp_path, {})
    blog.dir.mkdir(parents=True)
    (blog.dir / "posts.json").write_text("{not json", "utf-8")
    assert not blog.load()
    (blog.dir / "posts.json").write_text(json.dumps({"version": 0}), "utf-8")
    assert not blog.load()


@pytest.mark.parametrize("repo", ["", "nobody", "a/b/c", "/x"])
def test_bad_repo_rejected(repo):
    with pytest.raises(ValueError):
        Blog(repo)


def issues_route(by_author):
    """Fake /issues endpoint honouring `creator`, `page` and `per_page`."""

    def handler(params):
        items = by_author.get(params.get("creator"), [])
        if "creator" not in params:
            items = [i for group in by_author.values() for i in group]
        p = params["page"]
        return items[(p - 1) * 100 : p * 100]

    return handler


def test_org_repo_defaults_to_everyone(tmp_path):
    others = [dict(issue(n), user={"login": f"u{n}"}) for n in (1, 2)]
    blog, _ = make_blog(
        tmp_path,
        {
            "/repos/me/blog": {
                "open_issues_count": 2,
                "owner": {"type": "Organization"},
            },
            "/repos/me/blog/issues": issues_route({"u1": others[:1], "u2": others[1:]}),
        },
    )
    result = blog.fetch()
    assert result.author is None and sorted(result.posts) == [1, 2]
    assert result.posts[2]["author"] == "u2"
    blog.apply(result)
    assert blog.multi_author

    blog.write(blog.snapshot())
    again, _ = make_blog(tmp_path, {})
    assert again.load() and again.author is None  # auto mode remembers "everyone"


def test_owner_without_issues_falls_back_to_everyone(tmp_path):
    other = dict(issue(5), user={"login": "someone"})
    blog, client = make_blog(
        tmp_path,
        {
            "/repos/me/blog": {"open_issues_count": 1, "owner": {"type": "User"}},
            "/repos/me/blog/issues": issues_route({"someone": [other]}),
        },
    )
    result = blog.fetch()
    assert result.author is None and list(result.posts) == [5]
    creators = [
        p.get("creator") for path, p in client.calls if path.endswith("/issues")
    ]
    assert creators == ["me", None]


def test_explicit_author_never_falls_back(tmp_path):
    blog = Blog("me/blog", author="ghost", client=FakeClient({}), cache_root=tmp_path)
    blog.client.routes.update(
        {
            "/repos/me/blog": {"open_issues_count": 3},
            "/repos/me/blog/issues": issues_route({"x": [issue(1)]}),
        }
    )
    result = blog.fetch()
    assert result.author == "ghost" and result.posts == {}
    assert blog.dir.name == "me__blog__ghost"
    assert (
        Blog("me/blog", author="ALL", cache_root=tmp_path).dir.name == "me__blog__all"
    )
    assert Blog("me/blog", author="@me", cache_root=tmp_path).dir.name == "me__blog"


def test_limit_caps_pages_and_posts(tmp_path):
    many = [issue(n) for n in range(1000, 0, -1)]
    blog = Blog("me/blog", client=FakeClient({}), cache_root=tmp_path, limit=150)
    blog.client.routes.update(
        {
            "/repos/me/blog": {"open_issues_count": 1000},
            "/repos/me/blog/issues": issues_route({"me": many}),
        }
    )
    result = blog.fetch()
    pages = sorted(
        p["page"] for path, p in blog.client.calls if path.endswith("/issues")
    )
    assert pages == [1, 2]  # not 10
    assert len(result.posts) == 150


def test_unknown_repo_message_mentions_guess(tmp_path):
    blog = Blog(
        "nobody/gitblog", client=FakeClient({}), cache_root=tmp_path, guessed=True
    )
    with pytest.raises(NotFoundError, match="owner/repo"):
        blog.fetch()
