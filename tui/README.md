# yihong0618-blog

在终端里读 GitHub issue 博客。默认读 [yihong0618/gitblog](https://github.com/yihong0618/gitblog)，也能读任何人、任何仓库的 issues。

```bash
uvx yihong0618-blog                     # yihong0618/gitblog（发布到 PyPI 之后）
uvx yihong0618-blog 282                 # 直接打开 #282
uvx yihong0618-blog someone             # someone/gitblog（只写用户名默认 <用户名>/gitblog）
uvx yihong0618-blog owner/repo          # 任意仓库
uvx yihong0618-blog owner/repo#12       # 打开那个仓库的 #12，也可以写 owner/repo 12
uvx yihong0618-blog https://github.com/owner/repo/issues/12
uvx yihong0618-blog --list              # 只打印文章列表
```

谁的 issue：

- 默认只看 repo owner 自己发的（博客的用法）。
- owner 是组织，或者 owner 在这个仓库没发过 issue 时，自动改成看所有人的。
- `--author all` 强制看所有人的，`--author someone` 只看某个人的。
- 所有人模式下列表会显示 `@作者`，搜索框可以用 `@作者` 过滤；`c` 的“只看作者评论”指每篇的楼主。
- 大仓库默认只拉最近约 1000 条（`--limit` 调整，PR 也算在里面）。
- 直接打开的 issue 就算已经关闭、太老或者不是这个作者的，也会单独拉下来显示。

在本仓库里本地跑：

```bash
uvx --from ./tui yihong0618-blog          # 仓库根目录
cd tui && uv run yihong0618-blog          # 开发时
```

## 按键

| 键 | 作用 |
| --- | --- |
| `j` `k` / `↑` `↓` | 列表里移动，右侧实时预览 |
| `enter` | 进入正文，`j` `k` `space` `b` `g` `G` 滚动 |
| `esc` | 回到列表 / 清空搜索 |
| `/` | 搜索标题和正文，`#标签` 按标签、`@作者` 按作者过滤，例如 `#日记 2020` |
| `n` `p` | 下一篇 / 上一篇 |
| `c` | 切换：只看作者的评论 / 全部评论 |
| `o` | 在浏览器打开当前文章 |
| `t` | 隐藏 / 显示列表（窄终端读正文更舒服） |
| `r` / `ctrl+r` | 增量同步 / 全量同步 |
| `ctrl+p` | 命令面板（换主题等） |
| `q` | 退出 |

正文里指向同一仓库 issue 的链接会直接在 TUI 里跳转，其他链接用浏览器打开。

## GitHub token

未登录的 GitHub API 每个 IP 每小时只有 60 次。按顺序找 token：`GITHUB_TOKEN`、`GH_TOKEN`，最后试 `gh auth token`。只做只读请求。

## 性能

- **先显示缓存，再后台同步。** 缓存放在 `~/.cache/yihong0618-blog/`（或 `$XDG_CACHE_HOME`），启动不等网络。
- **增量同步。** 用 `since=上次同步时间` 只拉有变化的 issue，通常一个很小的请求；每周自动全量一次，把删除和转移的文章清掉。
- **首次全量并行。** 先用 `open_issues_count` 算出页数，所有页并发请求；第一页一到就先显示。
- **连接复用 + gzip。** 自带一个 keep-alive 连接池（支持 `HTTPS_PROXY`），后续请求省掉 TLS 握手（实测约 1.0s → 0.4s），列表数据 gzip 后大约小 3.5 倍。
- **评论懒加载。** 只在某篇停留约 0.35s 后才拉评论，按 issue 的 `updated_at` 缓存到磁盘；评论到了用 `append` 追加，不重新渲染正文。
- **渲染。** 移动光标时合并按键，只渲染最后停下的那篇；没写语言的代码块按纯文本处理，不让 Pygments 去猜语言（猜语言单篇能卡 1.5s）。
- **退出不卡。** 网络请求跑在 daemon 线程里，按 `q` 立即退出。
- 运行时只依赖 `textual`。

## 发布到 PyPI

```bash
cd tui
uv build
uv publish        # 需要 PyPI token，或在 PyPI 配置 trusted publishing 后在 CI 里发
```

发布之后 `uvx yihong0618-blog` 就能直接跑；以后更新用 `uvx yihong0618-blog@latest`。
