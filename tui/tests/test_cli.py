import pytest

from yihong0618_blog.cli import Target, main, parse_targets


@pytest.mark.parametrize(
    "args, expected",
    [
        ([], Target(None, None, False)),
        (["282"], Target(None, 282, False)),
        (["#282"], Target(None, 282, False)),
        (["frostming"], Target("frostming/gitblog", None, True)),
        (["@frostming"], Target("frostming/gitblog", None, True)),
        (["a-b/c.d_e"], Target("a-b/c.d_e", None, False)),
        (["owner/repo#12"], Target("owner/repo", 12, False)),
        (["owner/repo", "12"], Target("owner/repo", 12, False)),
        (["12", "owner/repo"], Target("owner/repo", 12, False)),
        (["https://github.com/o/r/issues/3"], Target("o/r", 3, False)),
        (["github.com/o/r.git"], Target("o/r", None, False)),
        (["https://github.com/o/r/issues/3#issuecomment-1"], Target("o/r", 3, False)),
    ],
)
def test_parse_targets(args, expected):
    assert parse_targets(args) == expected


@pytest.mark.parametrize(
    "args", [["a/b", "c/d"], ["1", "2"], ["o/r#1", "2"], ["not a repo"], ["a/b/c"]]
)
def test_parse_targets_rejects(args):
    with pytest.raises(ValueError):
        parse_targets(args)


def test_list_offline_multi_author(tmp_path, monkeypatch, capsys):
    from yihong0618_blog.github import Blog

    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path))
    blog = Blog("o/r", author="all")
    blog.posts = {
        1: {
            "number": 1,
            "title": "hi",
            "body": "",
            "created_at": "2024-01-01",
            "updated_at": "x",
            "labels": [],
            "comments": 0,
            "url": "",
            "author": "zed",
        }
    }
    blog.write(blog.snapshot())
    with pytest.raises(SystemExit) as exit_info:
        main(["o/r", "--author", "all", "--list", "--offline"])
    assert exit_info.value.code == 0
    assert "@zed" in capsys.readouterr().out
