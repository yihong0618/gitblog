"""GitHub API access, on-disk cache and incremental sync.

Kept free of Textual imports so ``--list`` and tests stay fast. Everything
that touches the network is blocking and meant to run off the UI thread.

Performance notes:

* One pooled keep-alive HTTPS connection per concurrent request (honouring
  ``HTTPS_PROXY``); reusing a connection saves the TLS handshake (~0.6s).
* gzip responses (the issue list shrinks ~3.5x).
* First run fetches every page in parallel, sized from ``open_issues_count``.
* Later runs ask only for issues updated ``since`` the last sync (usually one
  small request) and do a full re-sync at most once a week.
* Comments are fetched lazily per post and cached until the issue changes.
"""

from __future__ import annotations

import base64
import gzip
import http.client
import json
import os
import shutil
import socket
import ssl
import subprocess
import threading
import time
from concurrent.futures import Future
from pathlib import Path
from typing import Any, Callable, NamedTuple
from urllib.parse import unquote, urlencode, urlsplit

DEFAULT_REPO = "yihong0618/gitblog"
API_HOST = "api.github.com"
PER_PAGE = 100
CACHE_VERSION = 2
DEFAULT_LIMIT = 1000  # posts kept per repo; big repos only get the newest
ALL_AUTHORS = ("all", "*")
FULL_SYNC_INTERVAL = 7 * 24 * 3600
MAX_IDLE_CONNECTIONS = 4
USER_AGENT = "yihong0618-blog-tui"

Post = dict[str, Any]
Comment = dict[str, Any]


class GitHubError(Exception):
    """Any failure talking to GitHub, with a message fit for the UI."""


class NotFoundError(GitHubError):
    pass


class RateLimitError(GitHubError):
    def __init__(self, reset: int | None, authenticated: bool) -> None:
        self.reset = reset
        self.authenticated = authenticated
        when = time.strftime("%H:%M", time.localtime(reset)) if reset else "稍后"
        msg = f"GitHub API 请求次数已用完，{when} 恢复"
        if not authenticated:
            msg += "。设置 GITHUB_TOKEN 或执行 `gh auth login` 可提升到 5000 次/小时"
        super().__init__(msg)


def submit(fn: Callable[..., Any], *args: Any) -> Future:
    """Run ``fn`` in a daemon thread.

    Unlike ThreadPoolExecutor, daemon threads never keep the process alive,
    so quitting the TUI is instant even while a request is still in flight.
    """
    future: Future = Future()

    def run() -> None:
        if not future.set_running_or_notify_cancel():
            return
        try:
            future.set_result(fn(*args))
        except BaseException as exc:  # noqa: BLE001 - re-raised by .result()
            future.set_exception(exc)

    threading.Thread(target=run, daemon=True, name="gitblog-io").start()
    return future


def find_token(use_gh: bool = True) -> str | None:
    """GITHUB_TOKEN / GH_TOKEN, falling back to ``gh auth token``."""
    for key in ("GITHUB_TOKEN", "GH_TOKEN"):
        value = os.environ.get(key, "").strip()
        if value:
            return value
    gh = shutil.which("gh") if use_gh else None
    if gh:
        try:
            out = subprocess.run(
                [gh, "auth", "token", "--hostname", "github.com"],
                capture_output=True,
                text=True,
                timeout=3,
            )
        except (OSError, subprocess.SubprocessError):
            return None
        token = out.stdout.strip()
        if out.returncode == 0 and token:
            return token
    return None


def _https_proxy() -> str | None:
    from urllib.request import getproxies, proxy_bypass

    proxies = getproxies()
    proxy = proxies.get("https") or proxies.get("all")
    if not proxy:
        return None
    if "://" not in proxy:
        proxy = "http://" + proxy
    if not proxy.startswith(("http://", "https://")):
        return None  # socks & friends: not supported by the stdlib
    try:
        if proxy_bypass(API_HOST):
            return None
    except Exception:  # noqa: BLE001 - platform proxy lookups can be flaky
        pass
    return proxy


class Client:
    """Minimal GitHub REST client with a keep-alive connection pool."""

    def __init__(
        self,
        token: str | None = None,
        *,
        use_gh: bool = True,
        timeout: float = 20.0,
    ) -> None:
        self._token = token
        self._token_resolved = token is not None
        self._use_gh = use_gh
        self._token_lock = threading.Lock()
        self.timeout = timeout
        self._pool: list[http.client.HTTPSConnection] = []
        self._pool_lock = threading.Lock()
        self._ssl: ssl.SSLContext | None = None
        self._proxy: str | None = None
        self._proxy_resolved = False
        self.rate_remaining: int | None = None
        self.rate_reset: int | None = None

    @property
    def token(self) -> str | None:
        if not self._token_resolved:
            with self._token_lock:
                if not self._token_resolved:
                    self._token = find_token(self._use_gh)
                    self._token_resolved = True
        return self._token

    def _connect(self) -> http.client.HTTPSConnection:
        if self._ssl is None:
            self._ssl = ssl.create_default_context()
        if not self._proxy_resolved:
            self._proxy = _https_proxy()
            self._proxy_resolved = True
        if not self._proxy:
            return http.client.HTTPSConnection(
                API_HOST, 443, timeout=self.timeout, context=self._ssl
            )
        parts = urlsplit(self._proxy)
        conn = http.client.HTTPSConnection(
            parts.hostname or "",
            parts.port or 80,
            timeout=self.timeout,
            context=self._ssl,
        )
        headers = {}
        if parts.username:
            cred = f"{unquote(parts.username)}:{unquote(parts.password or '')}"
            headers["Proxy-Authorization"] = (
                "Basic " + base64.b64encode(cred.encode()).decode()
            )
        conn.set_tunnel(API_HOST, 443, headers=headers)
        return conn

    def _acquire(self) -> tuple[http.client.HTTPSConnection, bool]:
        with self._pool_lock:
            if self._pool:
                return self._pool.pop(), True
        return self._connect(), False

    def _release(self, conn: http.client.HTTPSConnection) -> None:
        with self._pool_lock:
            if len(self._pool) < MAX_IDLE_CONNECTIONS:
                self._pool.append(conn)
                return
        conn.close()

    def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        url = path + ("?" + urlencode(params) if params else "")
        headers = {
            "Accept": "application/vnd.github+json",
            "Accept-Encoding": "gzip",
            "User-Agent": USER_AGENT,
            "X-GitHub-Api-Version": "2022-11-28",
        }
        token = self.token
        if token:
            headers["Authorization"] = f"Bearer {token}"

        fresh_failures = 0
        while True:
            conn, reused = self._acquire()
            try:
                conn.request("GET", url, headers=headers)
                resp = conn.getresponse()
                raw = resp.read()
            except (OSError, http.client.HTTPException) as exc:
                conn.close()
                if reused:
                    continue  # stale keep-alive connection, retry on a new one
                fresh_failures += 1
                if fresh_failures >= 2 or isinstance(exc, socket.timeout):
                    raise GitHubError(f"无法连接 GitHub：{exc}") from exc
                time.sleep(0.5)
                continue
            break

        if resp.will_close:
            conn.close()
        else:
            self._release(conn)
        if (resp.getheader("Content-Encoding") or "").lower() == "gzip":
            raw = gzip.decompress(raw)
        remaining = resp.getheader("x-ratelimit-remaining")
        reset = resp.getheader("x-ratelimit-reset")
        if remaining is not None and remaining.isdigit():
            self.rate_remaining = int(remaining)
        if reset is not None and reset.isdigit():
            self.rate_reset = int(reset)
        if resp.status == 200:
            return json.loads(raw)

        try:
            message = str(json.loads(raw).get("message", ""))
        except (ValueError, AttributeError):
            message = raw[:200].decode("utf-8", "replace")
        if resp.status in (403, 429) and (
            remaining == "0" or "rate limit" in message.lower()
        ):
            raise RateLimitError(self.rate_reset, authenticated=bool(token))
        if resp.status == 401:
            raise GitHubError(
                "GitHub token 无效 (401)，请检查 GITHUB_TOKEN 或 gh auth 登录状态"
            )
        if resp.status == 404:
            raise NotFoundError(f"GitHub 上找不到 {path}")
        raise GitHubError(f"GitHub API {resp.status}: {message}")


def _slim_issue(item: dict[str, Any], colors: dict[str, str]) -> Post:
    labels = []
    for label in item.get("labels") or ():
        if isinstance(label, dict) and label.get("name"):
            labels.append(label["name"])
            colors[label["name"]] = label.get("color") or ""
    return {
        "number": item["number"],
        "title": item.get("title") or "",
        "body": (item.get("body") or "").replace("\r\n", "\n"),
        "created_at": item.get("created_at") or "",
        "updated_at": item.get("updated_at") or "",
        "labels": labels,
        "comments": int(item.get("comments") or 0),
        "url": item.get("html_url") or "",
        "author": (item.get("user") or {}).get("login") or "ghost",
    }


def _slim_comment(item: dict[str, Any]) -> Comment:
    return {
        "author": (item.get("user") or {}).get("login") or "ghost",
        "body": (item.get("body") or "").replace("\r\n", "\n"),
        "created_at": item.get("created_at") or "",
        "url": item.get("html_url") or "",
    }


def _write_json(path: Path, data: Any) -> None:
    """Atomic write: a crash or quit mid-write never corrupts the cache."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), "utf-8")
    os.replace(tmp, path)


def default_cache_root() -> Path:
    base = os.environ.get("XDG_CACHE_HOME") or os.path.join(
        os.path.expanduser("~"), ".cache"
    )
    return Path(base) / "yihong0618-blog"


class SyncResult(NamedTuple):
    posts: dict[int, Post]
    label_colors: dict[str, str]
    since: str | None
    full: bool
    changed: set[int]
    removed: set[int]
    author: str | None  # resolved author, None = everyone


def same_author(a: str | None, b: str | None) -> bool:
    return (a or "").lower() == (b or "").lower() and (a is None) == (b is None)


class Blog:
    """Open issues of one ``owner/repo`` (by one author or everyone) + cache.

    ``author``: a login; ``"all"``/``"*"`` for everyone; or ``None`` (auto):
    the repo owner, switching to everyone when the owner is an organisation
    or has never opened an issue there.
    """

    def __init__(
        self,
        repo: str = DEFAULT_REPO,
        author: str | None = None,
        client: Client | None = None,
        cache_root: Path | None = None,
        limit: int = DEFAULT_LIMIT,
        guessed: bool = False,
    ) -> None:
        owner, sep, name = repo.strip().strip("/").partition("/")
        if not sep or not owner or not name or "/" in name:
            raise ValueError(f"repo 需要是 owner/name 格式：{repo!r}")
        self.owner, self.name = owner, name
        self.repo = f"{owner}/{name}"
        self.guessed = guessed  # repo was guessed as <owner>/gitblog
        spec = (author or "").strip().lstrip("@")
        self.author_explicit = bool(spec)
        self.author: str | None = (
            None if spec.lower() in ALL_AUTHORS else (spec or owner)
        )
        self.limit = max(1, limit)
        self.client = client or Client()
        key = f"{owner}__{name}"
        if self.author is None and self.author_explicit:
            key += "__all"
        elif self.author is not None and self.author.lower() != owner.lower():
            key += f"__{self.author}"
        self.dir = (cache_root or default_cache_root()) / key.lower()
        self.posts: dict[int, Post] = {}
        self.label_colors: dict[str, str] = {}
        self.since: str | None = None
        self.full_synced_at = 0.0
        self.synced_at = 0.0

    # ---- cache -----------------------------------------------------------

    @property
    def _posts_path(self) -> Path:
        return self.dir / "posts.json"

    def _comments_path(self, number: int) -> Path:
        return self.dir / "comments" / f"{number}.json"

    def load(self) -> bool:
        try:
            data = json.loads(self._posts_path.read_text("utf-8"))
        except (OSError, ValueError):
            return False
        if (
            not isinstance(data, dict)
            or data.get("version") != CACHE_VERSION
            or data.get("repo") != self.repo
            or (
                self.author_explicit
                and not same_author(data.get("author"), self.author)
            )
        ):
            return False
        self.author = data.get("author")  # auto mode keeps what it resolved to
        self.posts = {int(p["number"]): p for p in data.get("posts") or ()}
        self.label_colors = data.get("label_colors") or {}
        self.since = data.get("since")
        self.full_synced_at = float(data.get("full_synced_at") or 0)
        self.synced_at = float(data.get("synced_at") or 0)
        return True

    def snapshot(self) -> dict[str, Any]:
        """Take on the UI thread, write with :meth:`write` from any thread."""
        return {
            "version": CACHE_VERSION,
            "repo": self.repo,
            "author": self.author,
            "since": self.since,
            "full_synced_at": self.full_synced_at,
            "synced_at": self.synced_at,
            "label_colors": dict(self.label_colors),
            "posts": list(self.posts.values()),
        }

    def write(self, snapshot: dict[str, Any]) -> None:
        _write_json(self._posts_path, snapshot)

    def ordered(self) -> list[Post]:
        """Newest first, the same order as the blog's README."""
        return sorted(
            self.posts.values(),
            key=lambda p: (p["created_at"], p["number"]),
            reverse=True,
        )

    # ---- sync ------------------------------------------------------------

    def needs_full_sync(self) -> bool:
        return (
            not self.posts
            or not self.since
            or time.time() - self.full_synced_at > FULL_SYNC_INTERVAL
        )

    def fetch(
        self,
        full: bool = False,
        on_progress: Callable[[dict[int, Post]], None] | None = None,
    ) -> SyncResult:
        """Blocking. Returns the new state without touching ``self``."""
        if full or self.needs_full_sync():
            return self._fetch_full(on_progress)
        return self._fetch_since()

    @property
    def multi_author(self) -> bool:
        return self.author is None

    @property
    def _max_pages(self) -> int:
        return -(-self.limit // PER_PAGE)

    def _trim(self, posts: dict[int, Post]) -> dict[int, Post]:
        if len(posts) <= self.limit:
            return posts
        newest = sorted(
            posts.values(), key=lambda p: (p["created_at"], p["number"]), reverse=True
        )
        return {p["number"]: p for p in newest[: self.limit]}

    def _params(self, author: str | None, **extra: Any) -> dict[str, Any]:
        params: dict[str, Any] = {"per_page": PER_PAGE, **extra}
        if author is not None:
            params["creator"] = author
        return params

    def apply(self, result: SyncResult) -> None:
        self.author = result.author
        self.posts = result.posts
        self.label_colors = result.label_colors
        self.since = result.since
        now = time.time()
        self.synced_at = now
        if result.full:
            self.full_synced_at = now

    def _issues_path(self) -> str:
        return f"/repos/{self.repo}/issues"

    def _fetch_full(
        self, on_progress: Callable[[dict[int, Post]], None] | None
    ) -> SyncResult:
        old = self.posts  # on_progress may swap in partial results meanwhile
        author = self.author if self.author_explicit else self.owner
        auto = not self.author_explicit
        repo_future = submit(self.client.get, f"/repos/{self.repo}")
        first = submit(self._get_page, author, 1)
        try:
            info = repo_future.result()
        except NotFoundError:
            hint = (
                "；只写用户名时默认读 <用户名>/gitblog，其他仓库请写 owner/repo"
                if self.guessed
                else ""
            )
            raise NotFoundError(
                f"找不到仓库 {self.repo}（私有仓库需要有权限的 token）{hint}"
            ) from None
        # open_issues_count (includes PRs and other people's issues) is an upper
        # bound for the page count, so every page can be requested at once.
        open_count = int(info.get("open_issues_count") or 0)
        if auto and (info.get("owner") or {}).get("type") == "Organization":
            author, first = None, submit(self._get_page, None, 1)
        posts, colors = self._fetch_pages(author, open_count, first, on_progress)
        if auto and author is not None and not posts and open_count:
            # The owner never opened an issue here: show everyone's instead.
            author = None
            posts, colors = self._fetch_pages(None, open_count, None, on_progress)

        changed = {n for n, p in posts.items() if old.get(n) != p}
        removed = set(old) - set(posts)
        since = max((p["updated_at"] for p in posts.values()), default=None)
        return SyncResult(posts, colors, since, True, changed, removed, author)

    def _get_page(self, author: str | None, page: int) -> list[dict[str, Any]]:
        params = self._params(
            author, state="open", sort="created", direction="desc", page=page
        )
        return self.client.get(self._issues_path(), params)

    def _fetch_pages(
        self,
        author: str | None,
        open_count: int,
        first: Future | None,
        on_progress: Callable[[dict[int, Post]], None] | None,
    ) -> tuple[dict[int, Post], dict[str, str]]:
        n_pages = min(max(1, -(-open_count // PER_PAGE)), self._max_pages)
        if first is None:
            first = submit(self._get_page, author, 1)
        rest = [submit(self._get_page, author, page) for page in range(2, n_pages + 1)]

        posts: dict[int, Post] = {}
        colors: dict[str, str] = {}

        def merge(items: list[dict[str, Any]]) -> None:
            for item in items:
                if "pull_request" not in item:
                    posts[item["number"]] = _slim_issue(item, colors)

        last = first.result()
        merge(last)
        if on_progress is not None and rest and posts:
            on_progress(dict(posts))
        for future in rest:
            last = future.result()
            merge(last)
        page = n_pages
        # issues opened while we were fetching
        while len(last) == PER_PAGE and page < self._max_pages:
            page += 1
            last = self._get_page(author, page)
            merge(last)
        return self._trim(posts), colors

    def _fetch_since(self) -> SyncResult:
        posts = dict(self.posts)
        colors = dict(self.label_colors)
        since = self.since or ""
        changed: set[int] = set()
        removed: set[int] = set()
        params = self._params(
            self.author,
            state="all",  # so closed posts disappear
            since=since,
            sort="updated",
            direction="asc",
        )
        page = 1
        while True:
            if page > self._max_pages:  # too much changed, start over
                return self._fetch_full(None)
            items = self.client.get(self._issues_path(), dict(params, page=page))
            for item in items:
                number = item["number"]
                if "pull_request" in item or item.get("state") != "open":
                    if posts.pop(number, None) is not None:
                        removed.add(number)
                else:
                    post = _slim_issue(item, colors)
                    if posts.get(number) != post:
                        changed.add(number)
                        posts[number] = post
                since = max(since, item.get("updated_at") or "")
            if len(items) < PER_PAGE:
                break
            page += 1
        trimmed = self._trim(posts)
        removed |= set(posts) - set(trimmed)
        changed &= set(trimmed)
        return SyncResult(
            trimmed, colors, since or None, False, changed, removed, self.author
        )

    # ---- comments --------------------------------------------------------

    def fetch_issue(self, number: int) -> Post:
        """Blocking. One issue, even if closed, old or by someone else."""
        try:
            item = self.client.get(f"{self._issues_path()}/{number}")
        except NotFoundError:
            raise NotFoundError(f"{self.repo} 没有 #{number}") from None
        if "pull_request" in item:
            raise NotFoundError(f"#{number} 是 pull request，不是 issue")
        return _slim_issue(item, {})

    def cached_comments(self, post: Post) -> list[Comment] | None:
        """Comments from disk, if still valid for this version of the post."""
        if not post.get("comments"):
            return []
        try:
            data = json.loads(self._comments_path(post["number"]).read_text("utf-8"))
        except (OSError, ValueError):
            return None
        if not isinstance(data, dict) or data.get("updated_at") != post["updated_at"]:
            return None
        return data.get("items")

    def fetch_comments(self, post: Post) -> list[Comment]:
        """Blocking. Fetches all pages in parallel and caches the result."""
        number = post["number"]
        path = f"/repos/{self.repo}/issues/{number}/comments"
        n_pages = max(1, -(-int(post.get("comments") or 0) // PER_PAGE))
        if n_pages == 1:
            pages = [self.client.get(path, {"per_page": PER_PAGE, "page": 1})]
        else:
            futures = [
                submit(self.client.get, path, {"per_page": PER_PAGE, "page": page})
                for page in range(1, n_pages + 1)
            ]
            pages = [future.result() for future in futures]
        page = n_pages
        while len(pages[-1]) == PER_PAGE:
            page += 1
            pages.append(self.client.get(path, {"per_page": PER_PAGE, "page": page}))
        items = [_slim_comment(c) for chunk in pages for c in chunk]
        try:
            _write_json(
                self._comments_path(number),
                {"updated_at": post["updated_at"], "items": items},
            )
        except OSError:
            pass  # a read-only cache dir shouldn't break reading
        return items
