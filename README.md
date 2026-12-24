# DSH 个人插件索引

`ymkdr` 的公开 DeepSeek Harness 插件更新索引（DSH plugin index format 1）。DSH 内置的 **Custom plugin indexes / Discover** 会读取它来安装插件，并从新版本标签自动生成可用的 Update。

索引地址（GitHub Pages）：

```text
https://ymkdr.github.io/dsh-plugin-index/index.json
```

备用地址：`https://raw.githubusercontent.com/ymkdr/dsh-plugin-index/main/index.json`。

## 在 DSH 中安装

1. 打开 **Plugins**，在实验性插件中启用 **Custom plugin indexes**（如果尚未启用）。
2. 切到 **Discover**，点 **Add index source**，填入上面的 GitHub Pages 地址。
3. 在索引中搜索想用的插件并点 **Install**。

当前收录：

- `@local/dsh-visual-review` — UI 分工与视觉评审
- `@local/dsh-gpt-codex` — GPT 按模型提示词适配
- `dsh-cost-steward` — 省流管家

## 插件用户怎样更新

以后作者发布 `vX.Y.Z` tag 后，索引会自动出现对应版本。用户只需要：

1. 打开 **Plugins → Discover**（或点刷新）；
2. 看到该插件的 **Update available** / **Update**；
3. 点更新并确认。

DSH 不会在后台静默安装；它负责发现并提示更新，最后一步由用户确认。更新会把旧的固定 commit 替换为索引里的新 commit，失败时会尝试恢复旧版本。

**之前直接通过 `github:ymkdr/...` 安装的用户**：这种副本不是由索引的固定 commit 安装的，DSH 不会给出 Update。请先在 **Plugins → Installed** 里 Remove，再从 **Discover** 安装一次；之后就能持续收到 Update。

## 作者发布新版本

1. 在插件仓库里更新 `package.json` 的 `version`、`engines.dsh` 和 README，跑测试并提交。
2. 创建并推送同名 tag，例如版本 `0.5.3` 对应 `v0.5.3`：

```powershell
git push origin main
git tag v0.5.3
git push origin v0.5.3
```

3. 索引仓库的 `Refresh plugin index` 工作流每 15 分钟运行一次，也可以用 Actions 页的 **Run workflow** 立即运行。它会重新生成 `index.json` 并自动提交。GitHub Actions 的定时任务可能有队列延迟；仓库长期无活动时计划任务也可能被 GitHub 暂停，此时手动运行一次即可恢复。

一个 tag 会被收录，当且仅当：

- tag 名是 `vX.Y.Z`（支持预发布后缀，如 `v0.6.0-rc.1`）；
- tag 指向的 `package.json` 中 `version` 与 `X.Y.Z` 相同；
- 该包声明了 `dsh.bundle`；
- 它包含非空 `engines.dsh`。没有兼容范围的版本不会进入索引，避免大版本升级时被默默放行。

不要修改已经发布 tag 的 commit；版本和 commit 一次确定，之后只推进新版本。

## 维护

- `sources.json` 是要扫描的公开仓库列表。单仓库直接写 `"owner/repo"`；monorepo 可以写 `{ "repo": "owner/repo", "path": "packages/foo" }`。
- `scripts/build-index.mjs` 通过 GitHub API 读取 tags/commits，通过 Raw 读取该 tag 的 `package.json` 和 `locale/*.json`，生成固定到完整 commit 的版本记录。
- `index.json` 是生成文件，不要手改。
- 本地重新生成（不提交也可检查）：

```powershell
$env:GITHUB_TOKEN = gh auth token
node scripts/build-index.mjs
node --test test.mjs
```

无需安装任何 npm 依赖，Node 22 即可。在 Windows 本机若遇到 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`，改用 `node --use-system-ca scripts/build-index.mjs`（本次已验证）。
