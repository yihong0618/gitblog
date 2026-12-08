"""Command line entry point: ``yihong0618-blog``."""

from __future__ import annotations

import argparse
import re
import sys
from typing import NamedTuple

from .github import DEFAULT_LIMIT, DEFAULT_REPO

_NUMBER = re.compile(r"^#?(\d+)$")
_URL = re.compile(
    r"^(?:https?://)?(?:www\.)?github\.com/([^/\s]+)/([^/\s#?]+?)(?:\.git)?"
    r"(?:/(?:issues|pull)/(\d+))?/?(?:[?#].*)?$",
    re.IGNORECASE,
)
_REPO = re.compile(r"^([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:#(\d+))?$")
_OWNER = re.compile(r"^@?([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)$")

EXAMPLES = """\
例子:
  yihong0618-blog                      读 yihong0618/gitblog
  yihong0618-blog 282                  直接打开 #282
  yihong0618-blog frostming            读 frostming/gitblog（只写用户名默认 <用户名>/gitblog）
  yihong0618-blog owner/repo           读任意仓库里 owner 发的 issue
  yihong0618-blog owner/repo#12        打开那个仓库的 #12
  yihong0618-blog https://github.com/owner/repo/issues/12
  yihong0618-blog owner/repo --author all      所有人的 issue
  yihong0618-blog owner/repo --author someone  只看 someone 发的
"""


class Target(NamedTuple):
    repo: str | None
    number: int | None
    guessed: bool  # repo was inferred as <owner>/gitblog


def parse_targets(values: list[str]) -> Target:
    """``[owner | owner/repo | owner/repo#N | issue URL] [N]`` in any order."""
    repo: str | None = None
    number: int | None = None
    guessed = False
    for raw in values:
        value = raw.strip()
        m = _NUMBER.match(value)
        if m:
            if number is not None:
                raise ValueError("只能指定一个 issue 编号")
            number = int(m.group(1))
            continue
        m = _URL.match(value) or _REPO.match(value)
        if m:
            this, n = f"{m.group(1)}/{m.group(2)}", m.group(3)
        else:
            m = _OWNER.match(value)
            if not m:
                raise ValueError(
                    f"看不懂 {raw!r}：可以写 owner、owner/repo、owner/repo#12、issue 链接或编号"
                )
            this, n, guessed = f"{m.group(1)}/gitblog", None, True
        if repo is not None:
            raise ValueError("只能指定一个仓库")
        repo = this
        if n is not None:
            if number is not None:
                raise ValueError("只能指定一个 issue 编号")
            number = int(n)
    return Target(repo, number, guessed)


class _Version(argparse.Action):
    def __call__(self, parser, namespace, values, option_string=None):  # type: ignore[no-untyped-def]
        from importlib.metadata import version

        print(f"yihong0618-blog {version('yihong0618-blog')}")
        parser.exit()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="yihong0618-blog",
        description="在终端里读任何人的 GitHub issue 博客（默认 yihong0618/gitblog）。",
        epilog=EXAMPLES,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "target",
        nargs="*",
        help="owner / owner/repo / owner/repo#12 / issue 链接 / issue 编号",
    )
    parser.add_argument("--repo", help=argparse.SUPPRESS)  # kept for compatibility
    parser.add_argument(
        "-a",
        "--author",
        help="只看这个人发的 issue；all 表示所有人。"
        "默认是 repo owner，owner 是组织或没发过 issue 时自动换成所有人",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=DEFAULT_LIMIT,
        help="大仓库只拉最近的约这么多条 issue（含 PR 计数，默认 %(default)s）",
    )
    parser.add_argument("--offline", action="store_true", help="只读本地缓存，不联网")
    parser.add_argument("--refresh", action="store_true", help="忽略增量，全量重新同步")
    parser.add_argument(
        "--list", action="store_true", help="打印文章列表后退出（不进 TUI）"
    )
    parser.add_argument("-V", "--version", nargs=0, action=_Version, help="显示版本")
    return parser


def _print_list(blog, args) -> int:  # type: ignore[no-untyped-def]
    from .github import GitHubError

    if not args.offline:
        try:
            blog.apply(blog.fetch(full=args.refresh))
            blog.write(blog.snapshot())
        except GitHubError as exc:
            print(f"同步失败：{exc}", file=sys.stderr)
            if not blog.posts:
                return 1
    for post in blog.ordered():
        labels = f"  [{', '.join(post['labels'])}]" if post["labels"] else ""
        author = f"  @{post.get('author', '')}" if blog.multi_author else ""
        print(
            f"#{post['number']:<5} {post['created_at'][:10]}  {post['title']}{author}{labels}"
        )
    return 0


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        target = parse_targets(args.target)
    except ValueError as exc:
        parser.error(str(exc))
    if target.repo and args.repo:
        parser.error("仓库写了两次：位置参数和 --repo 只能用一个")
    if args.limit < 1:
        parser.error("--limit 至少是 1")

    from .github import Blog

    try:
        blog = Blog(
            target.repo or args.repo or DEFAULT_REPO,
            args.author,
            limit=args.limit,
            guessed=target.guessed,
        )
    except ValueError as exc:
        parser.error(str(exc))
    blog.load()

    if args.list:
        try:
            sys.exit(_print_list(blog, args))
        except BrokenPipeError:  # e.g. `| head`
            sys.exit(0)

    from .app import BlogApp

    BlogApp(
        blog, offline=args.offline, full_sync=args.refresh, open_number=target.number
    ).run()


if __name__ == "__main__":
    main()
