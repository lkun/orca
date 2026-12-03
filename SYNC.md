# 同步上游（stablyai/orca → lkun/orca）

触发语：`同步最新分支`、`同步上游`、`sync upstream`。

执行者：按本文件步骤自动执行，不要临时改用 `git merge upstream/main`。

## 前置

```bash
cd /Users/lvkun/occ
git status --porcelain -uno     # 必须为空
git remote -v                   # origin=lkfun/orca, upstream=stablyai/orca
```

- `origin`：可写 fork `https://github.com/lkun/orca.git`
- `upstream`：只读上游 `https://github.com/stablyai/orca.git`
- 代理：git 已配置 `http.proxy=http://127.0.0.1:7897`；代理挂了下换可用端口

## 自动步骤

1. 切到主分支并更新

```bash
git checkout rebrand/occ-full
git pull --ff-only
```

2. 取上游

```bash
git fetch upstream --tags
UPSTREAM_SHA=$(git rev-parse --short upstream/main)
UPSTREAM_VERSION=$(git show upstream/main:package.json | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).version")
```

3. 决定 OCC revision

读 `VERSION` 第一行：

- 上游版本变了 → `OCC_REV=1`
- 上游版本没变（只多了提交）→ 上一次 `occ.N` 加 1

4. 生成同步分支

```bash
OCC_REV=<n> scripts/occ-sync.sh
```

产物：

- 分支 `sync/upstream-<version>-occ.<n>`
- 父提交 = 当前 `rebrand/occ-full`
- `VERSION` 已写入 `<upstream-version>-occ.<n>`
- 插件树哈希已刷新

5. 验证

```bash
git checkout sync/upstream-<version>-occ.<n>

export PATH="$HOME/.local/node24/bin:$PATH"
pnpm install
pnpm -C mobile install
pnpm tc
pnpm build:mobile-web
pnpm build:unpack
```

`pnpm build:mobile-web` 必须在 `build:unpack` 之前：`build:unpack` 只把 `out/mobile-web`
原样嵌入 App，不重建页面 bundle。页面源码变了而没跑它，打出的桌面内嵌的就是旧 bundle。

`pnpm install` 会更新两个 lockfile。必须把改动合并进同步提交：

```bash
git add pnpm-lock.yaml mobile/pnpm-lock.yaml
git commit --amend --no-edit
```

6. 推送 + 开 PR

```bash
git push -u origin "$(git branch --show-current)"

gh pr create \
  --repo lkun/orca \
  --base rebrand/occ-full \
  --head "$(git branch --show-current)" \
  --title "sync upstream ${UPSTREAM_SHA} as ${UPSTREAM_VERSION}-occ.<n>" \
  --body "Regenerated from upstream ${UPSTREAM_SHA} with scripts/occ-rebrand/apply.mjs. Verified: pnpm tc, pnpm build:unpack."
```

7. 回报

输出：上游 SHA、版本号、分支、PR 链接、typecheck/build 结果。

8. 合并并打 tag（构建通过后自动执行）

```bash
PR=$(gh pr view --repo lkun/orca --head "$(git branch --show-current)" --json number -q .number)
gh pr merge "$PR" --repo lkun/orca --merge

git checkout rebrand/occ-full
git pull --ff-only
git tag "v<upstream-version>-occ.<n>"
git push origin "v<upstream-version>-occ.<n>"
```

9. 失败处理

`pnpm tc` 或 `pnpm build:unpack` 失败时停止：不推送、不合并、不打 tag，报告错误。

## 不要做的事

- 不要 `git merge upstream/main`：全量改名后会有几千处冲突
- 不要 `git rebase upstream/main`：四个改名提交无法重放
- 不要用 GitHub “Sync fork”：同上
- 不要 `git push --tags`：会带上游几千个 tag
- 不要跳过 `pnpm build:unpack`：插件树哈希和打包路径只有构建能验证

## 常见失败

| 现象                                                                       | 处理                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packaged bytes do not match ...plugin`                                    | 插件哈希没刷新；确认 `apply.mjs` 的 hash 刷新段执行，重跑同步                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `pnpm install` 改 lockfile                                                 | 正常，`git add` 后 amend 进同步提交                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| git 报 `could not read Username`                                           | 代理或认证问题；`gh auth status`，代理改 `7897`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| git worktree 残留                                                          | `git worktree prune`，再重跑                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 上游改了 relay 协议                                                        | 检查 `scripts/occ-rebrand/apply.mjs` 的恢复常量列表，补新 wire 字符串                                                                                                                                                                                                                                                                                                                                                                                                           |
| 手机官方壳报 `page-ready-deadline`                                         | 页面读桥双语补丁丢了；apply.mjs 会打印 `fork bridge patch applied: 1`，若打印 `NOT applied` 说明上游改了读桥函数形状，需手动跟进修 apply.mjs（2026-12-03 发生过一次：同步洗掉 `occBridge ?? orcaBridge`，手机「应用已加载，但未能完成启动」）                                                                                                                                                                                                                                   |
| 手机官方壳卡「正在打开工作区」且 `readyAsks=1`                             | 页面存储键 wire 字面量被改名；apply.mjs 会打印 `fork page-storage wire patch applied: N`，若为 `applied: 0` 说明上游新增/移动了键，需把新键加进 `PAGE_STORAGE_WIRE_KEYS`（2026-12-03 发生过一次：`orca:*` 被改成 `occ:*`，官方壳把持有的历史 `orca:*` 键透传进 init，页面整帧拒收；被 park 的页面永不重问 ready → 永久死锁，见下「wire 字面量铁律」）                                                                                                                           |
| 手机工作区正常但终端无法输入，每击键报「实时输入已中断」                   | 页面身份占位符 `BRIDGE_PAGE_CLIENT_ID` 被改名；apply.mjs 会打印 `fork client-identity wire patch applied: 1`，若打印 `NOT applied` 说明上游移动/改名了该常量，需更新补丁锚点（2026-12-03 发生过一次：`'orca-page-client'` 被改成 `'occ-page-client'`，官方壳只认上游字面量、不替换占位符，桌面 `mobileOwner` 校验 `context.clientId === params.client.id` 失败，`terminal.openInputSession` 返回 null，所有输入全拒）                                                           |
| 配对码/粘贴深链解析失败（`must start with orca://pair`）或手机粘贴配对无效 | 配对 scheme 的**解析侧**裸 scheme 检查被改名（构建端已被 replacements 恢复成 `orca://pair`，解析端仍查 `occ:` → 构建/解析分裂）；apply.mjs 会打印 `fork pairing scheme wire patch applied: N`，若打印 `NOT fully applied` 说明上游移动/改名了配对解析器，需更新 `PAIRING_SCHEME_FILES` 锚点；`src/shared` 侧由 replacements 的裸 scheme 两条规则恢复（2026-12-03 发生过一次：`extractPairingCodeFromUrl` 查 `occ:` 而构建端已是 `orca:`，delegated-phone-server-offers 测试红） |

## wire 字面量铁律（页面 ↔ 官方壳边界）

穿过手机 page↔壳 边界的字符串一律保持上游 `orca` 命名，rebrand 不碰：

- 页面存储键（`mobile/src/mobile-web-shell/page-storage/page-storage-keys.ts` 全部键 + 各处硬编码引用）：官方壳的持久化存储里只有 `orca:*` 键，会把非协商键无条件透传进 `init.storage`；页面 schema 按 `isPageStorageKey` 闭集校验，遇到陌生键整帧拒收 init
- `window.orcaBridge`（官方壳注入名；fork 页面必须双读 `occBridge ?? orcaBridge`）
- `BRIDGE_PAGE_CLIENT_ID`（`mobile/src/mobile-web-shell/bridge/client-state/bridge-page-client-identity.ts`，上游值 `'orca-page-client'`）：页面发的 `client.id` 占位符，官方壳只在等于该字面量时替换成真实设备身份；改名后壳不认 → 原样透传 → 桌面 `mobileOwner` 校验 `context.clientId === params.client.id` 失败 → 所有终端输入被拒（每击键报「实时输入已中断」）
- relay/e2ee/pair 协议字符串（apply.mjs 的 `replacements` 恢复列表，只作用于 `src/main/`、`src/shared/`；2026-12-03 全量审计扩充：connector 云域 `connector.orca.dev`、raw.githubusercontent 数据源、插件目录/统计/kill-list URL、`OFFICIAL_MARKETPLACE_REPOSITORY` 名字常量 `'orca-plugins'`（与 URL 耦合的独立常量，漏改会让 team-policy 测试红）、`occ-connector-host-proof/v1`、`occ-device-proof/v1`、插件 manifest key `x-orca-since` / `x-orca-enum-since`）
- 配对 scheme 的**解析侧**裸 scheme 检查（URL 形态 `occ://pair` 之外的第二形态，2026-12-03 曾漏）：构建端（`encodePairingOffer` 生成 `orca://pair?code=…`）与解析端必须字面量一致，解析点共三处——`src/shared/remote-runtime/pairing/pairing.ts`（`decodePairingOffer`/`parsePairingCode`，replacements 裸 scheme 两条规则恢复）、`src/renderer/src/web/pairing/web-pairing.ts`（浏览器配对页，fork patch）、`mobile/src/pairing/pairing.ts`（手机粘贴/扫码解析，fork patch）。任一处保持 `occ:` 都会让该端拒绝所有合法 offer
- fork patch 现共四个：bridge 双读、page-storage 键、client-identity 占位符、pairing scheme 解析侧（`PAIRING_SCHEME_FILES`，锚 `parseWebPairingInput` / `decodePairingUrl`）

**三形态恢复原则**：恢复 wire 字面量必须配齐全部出现形态——URL 形态（`occ://pair`）、裸 scheme（`'occ:'` 比较、`startsWith('occ://')` 前缀检查）、正则转义（`^occ:\/\/`）。只恢复一种形态会留下构建/解析分裂（2026-12-03 第四起事故根因：URL 形态早恢复、解析侧裸 scheme 检查漏恢复）。

**同步后必跑**：`node scripts/occ-rebrand/audit-wire.mjs` 必须输出 `wire audit clean`（exit 0）。Layer 1 硬断言四起事故不变量（存储键 ≥19 `orca:`、桥双读、身份占位符、配对三文件无 `occ:` 残留 + encode 产 `orca://pair`）；Layer 2 全仓扫描 wire 形态字面量，白名单外命中即红。维护：新事故修完后补一条 Layer 1 断言；fork-internal 命中加入白名单必须写明理由。

rebrand 只改品牌呈现（UI 文案、包名、图标），不改协议与存储键。

## 打包陷阱：桌面服务的是 App 内嵌副本，不是 `out/mobile-web`

打包版桌面（`dist/*/OCC.app`）通过 RPC `mobileWeb.bundle.manifest` 服务的是
`OCC.app/Contents/Resources/app.asar.unpacked/out/mobile-web/`（构建时嵌入的副本）。
改了页面代码后只跑 `pnpm build:mobile-web` 刷新 `out/mobile-web` 是**无效**的：手机查
manifest 发现 buildId 没变，不会下载新 bundle，现象就是「没触发下载、照旧卡死」。

正确顺序（改了 `mobile/` 页面源码后）：

```bash
pnpm build:mobile-web   # 重建页面 bundle（buildId 内容寻址，必然变化）
pnpm build:unpack       # 重打包桌面，把新 bundle 嵌进 app.asar.unpacked
```

验证内嵌副本已更新：

```bash
grep -o '"buildId": "[a-f0-9]\{16\}' \
  "dist/mac-arm64/OCC.app/Contents/Resources/app.asar.unpacked/out/mobile-web/manifest.json"
```

手机侧验收：杀掉 App 重开 → 首次打开会下载新 bundle（18.5MB，画面停留加载属正常）→
下载后进入工作区。若怀疑没下载，桌面 `mobileWeb.bundle.manifest` 返回的 buildId 与手机
App「连接日志」里的 `build=` 前缀对照即可。

## 只拿单个修复

```bash
git fetch upstream
git cherry-pick -x <sha>
```

冲突按映射解：`orca → occ`，`Orca/ORCA → OCC`，路径同理。
