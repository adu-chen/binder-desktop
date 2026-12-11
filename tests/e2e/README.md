# Binder E2E 测试脚手架

本目录是 Binder 的端到端（E2E）测试底座：确定性语料生成器、网关编排器、macOS 应用编排器、
统一 runner，以及冷启/CSP/版本、网关鉴权矩阵、workspace、编辑冲突/移除、云端鉴权/Agent、9 类格式打开、工作区切换、Shell 命令面板/快捷键八条真机切片。目录内代码只服务于测试，
不进入 `src/` / `src-tauri/` 运行时。

## 目录结构

```text
tests/e2e/
├── README.md                     # 本文件：运行说明与契约
├── ROADMAP.md                    # E2E 路线图、任务拆分与并行组派发清单
├── run_e2e.mjs                   # 顺序执行 specs、超时/聚合/JSON artifact
├── FINDINGS.md                   # E2E 发现记录（CSP、XLSX/PPTX 视觉、HTML 验证盲区）
├── investigations/               # 已知会失败的业务链诊断（不进入 runner/CI）
├── VALIDATION_MATRIX.md          # 完整验证矩阵（格式/能力/状态/视觉/数据/时序）
├── tools/
│   └── check_format_csp.mjs      # 多格式打开 CSP 诊断（不进入 runner/CI）
├── .gitignore                    # 忽略 artifacts/
├── fixtures/
│   └── generate_corpus.mjs       # 确定性多格式语料生成器（9 类文件）
├── helpers/
│   ├── gateway_harness.mjs       # cloud/dev-gateway 进程编排 + 账号/401/402/403 辅助
│   └── app_harness.mjs           # macOS .app 编排 + 控制桥 /health、/cmd + bundle 版本
└── specs/
    ├── README.md                 # 用例目录与命名契约
    ├── gw-gate-auth-matrix.e2e.mjs   # 401/402/403/200 网关鉴权矩阵
    ├── sys-cold-start.e2e.mjs        # 冷启 + 版本 + CSP/欢迎页空态
    ├── sys-smoke-workspace.e2e.mjs   # workspace 真机烟测（ping → getProbe → 打开语料目录）
    ├── ws-save-conflict-remove.e2e.mjs # 编辑 md/txt/html → 外部改写冲突 → 软隐藏/彻底删除
    ├── cloud-auth-agent.e2e.mjs      # 本地网关 dev 登录 → 402 → Agent 消息 → Strict Opt-in 遥测
    ├── formats-open.e2e.mjs          # 9 类格式 host 挂载 + CSP/errors/rejections 三空
    ├── ws-switch-workspaces.e2e.mjs  # A/B workspace 菜单切换 + 文件树投影 + 清理
    └── shell-palette-shortcuts.e2e.mjs # Mod+Shift+P 命令面板执行/关闭 + Mod+/ 快捷键速查
```

## 前置条件

- Node.js **>= 22.5**（`cloud/dev-gateway` 使用内置 `node:sqlite`；当前验证版本 v23.11.0）。
- 仓库根目录已安装依赖（语料生成器复用根目录的 `jszip`，无需额外安装）。
- macOS（应用编排器只支持 macOS 真机；其他平台未测试）。
- 应用烟测需要一个带 `e2e-harness` 特性、且前端以 `VITE_E2E_HARNESS=1` 构建的 `.app`。
  设置 `BINDER_E2E_APP_BIN=/path/to/Binder.app`（或 `.../Contents/MacOS/binder`）可直接复用；
  未设置时 `app_harness.mjs` 会按附录 B 命令自动构建（可能耗时数分钟）。
- 云端切片使用本地 `http://127.0.0.1` dev-gateway；仅 `e2e-harness` 编译特性允许该地址，
  正式 Release 仍强制 HTTPS/非回环。
- 并行开发时其他会话的 `tauri build` 可能覆盖 `src-tauri/target/release/bundle/macos/Binder.app`。
  跑 `--repeat`/稳定性/CI 前建议把 E2E 构建复制到独立路径（如
  `ditto .../Binder.app /tmp/binder-e2e-app/Binder.app`）并让 `BINDER_E2E_APP_BIN` 指向副本；
  CI job 内构建与运行独占，无此竞态。
- 只依赖本机回环地址；没有网络下载、没有 `.env` 依赖、不读取真实 provider 密钥。

## 1. 语料生成器

### 运行

```bash
node tests/e2e/fixtures/generate_corpus.mjs /tmp/binder-e2e-fixture-check
```

默认输出目录为 `os.tmpdir()/binder-e2e-corpus`。可用参数：

| 参数 | 说明 |
|---|---|
| `[outDir]` | 输出目录（不存在则创建） |
| `--clean` | 先删除输出目录；对 `/`、home、仓库根及其内部路径 fail-closed 拒绝，请使用仓库外临时目录 |
| `--determinism-check` | 生成两次到不同临时目录，逐文件比较 SHA-256 |
| `--quiet` | 不打印逐文件表格 |
| `--help`, `-h` | 帮助 |

生成后默认自动校验；全部通过时退出码 0，任一失败退出码 1。

### 生成的 9 类文件

| 文件 | 内容要点 |
|---|---|
| `standard.docx` | Heading/Normal 样式、标题、正文、带边框表格、内嵌 PNG（`word/media/image1.png`） |
| `standard.pptx` | 2 页幻灯片：标题 + 正文 + 形状 + 图片；完整 master/layout/theme 关系 |
| `standard.xlsx` | 3 个 sheet；数字、单元格公式、跨 sheet 公式、缓存值 |
| `self-contained.html` | 单文件 HTML5：内联 CSS、内联 SVG、base64 PNG，无外链 |
| `mermaid-latex-code.md` | Mermaid 图、行内/块级 LaTeX、两种语言代码块、GFM 表格 |
| `large.txt` | > 1 MiB 的确定性长文本，末尾有固定结束标记 |
| `minimal.pdf` | PDF 1.4，单页 Helvetica 文本 + 矢量矩形，xref 偏移按真实字节计算 |
| `image.png` | 96×64 RGB PNG，`zlib` 压缩 + 手写 CRC32 分块（IHDR/IDAT/IEND） |
| `standard.epub` | EPUB 3：`mimetype` 为首个且 STORE 未压缩的 entry，含 container/opf/nav/2 章/样式/封面 |

### 字节级确定性

同一仓库、同一 Node/JSZip 版本下，每次生成的文件字节完全一致：

- ZIP entry 固定时间戳 `2026-01-01T00:00:00Z`；XML 属性顺序与 entry 顺序固定。
- 内容中不使用 `Date.now()`、`Math.random()`、`crypto.randomUUID()`、locale 格式化或环境变量。
- 生成后可用 `--determinism-check` 或手动对比：

```bash
node tests/e2e/fixtures/generate_corpus.mjs /tmp/corpus-a --quiet
node tests/e2e/fixtures/generate_corpus.mjs /tmp/corpus-b --quiet
shasum -a 256 /tmp/corpus-a/* /tmp/corpus-b/*
```

### 编程接口

```js
import { generateCorpus, verifyCorpus, FIXTURE_NAMES } from "./fixtures/generate_corpus.mjs";

const result = await generateCorpus("/tmp/corpus", { clean: true, determinismCheck: true });
// result: { outDir, files: [{ name, size, sha256 }], verification: { ok, checks } }

const check = await verifyCorpus("/tmp/corpus");
// check: { ok, files, errors }
```

内置校验范围：文件存在且非空、最小体积、ZIP CRC（`JSZip` + `checkCRC32`）、关键 OOXML/EPUB
entry 清单、XML 声明、EPUB `mimetype` 首 entry + STORE、PDF header/xref/EOF、PNG 签名/分块。
未做 OOXML XSD / EPUB schema 级校验（当前环境无 XSD/epubcheck）；不要把它表述为“通过 Office 原生打开验证”。

## 2. 网关编排器（cloud/dev-gateway）

### 自检

```bash
node tests/e2e/helpers/gateway_harness.mjs --self-check
```

自检会：自动分配空闲端口 → 以独立进程组拉起真实 `cloud/dev-gateway/server.mjs` →
轮询 `/health` → 种子账号 → 验证 `/gate/check` 200 → 注入缺失/非法/已撤销令牌并确认 401 →
通过 admin override 注入额度耗尽并确认 402 → 恢复额度 → `SIGTERM`/`SIGKILL` 清理进程树 →
断言端口关闭、进程组消失、临时 `GW_DATA_DIR` 已删除。全部通过时退出码 0，并输出
`GATEWAY_HARNESS_JSON_BEGIN/END` 之间的机器可读结果。

可选参数：`--keep-data-dir`、`--repo-root=<path>`、`--port=<n>`、`--startup-timeout-ms=<n>`、
`--daily-quota=<n>`。

### 在用例中使用

```js
import { createGatewayHarness } from "../helpers/gateway_harness.mjs";

const gateway = createGatewayHarness(); // 自动分配端口、隔离数据目录、随机 admin token
await gateway.start();
try {
  const account = await gateway.seedAccount("qa-e2e@example.com");

  // 200：正常门禁
  const ok = await gateway.checkGate(account.token);

  // 401：缺失 / 非法 / 已撤销令牌
  await gateway.checkGate();                              // missing token -> 401
  await gateway.checkGate(gateway.injectUnauthorized());  // invalid token -> 401
  const revoked = await gateway.injectRevokedToken("qa-revoked@example.com");
  await gateway.checkGate(revoked);                       // revoked token -> 401

  // 402：通过 admin override 把该用户日额度置 0
  await gateway.injectQuotaExceeded(account.userId);
  await gateway.checkGate(account.token);                 // -> 402 reason=quota_exceeded
  await gateway.clearQuotaExceeded(account.userId);       // -> 恢复 200
} finally {
  await gateway.stop(); // 幂等；断言进程组/端口/临时目录均已清理，失败会抛 GatewayCleanupError
}
```

### 生命周期与隔离保证

- **端口**：`getFreePort()` 绑定 `127.0.0.1:0` 取空闲端口后关闭；启动时若端口被占用则换端口重试
  （最多 3 次），绝不杀掉已有进程。
- **进程组**：`detached: true` 启动；停止时先对进程组发 `SIGTERM`，超时再 `SIGKILL`，并校验
  `process.kill(-pid, 0)` 已返回 `ESRCH`。
- **数据隔离**：每次运行使用 `fs.mkdtemp(os.tmpdir() + "/binder-e2e-gw-")` 作为 `GW_DATA_DIR`；
  默认在 `stop()` 后删除。调用方显式传入的 `dataDir` 不会被删除。
- **密钥隔离**：不加载 `cloud/dev-gateway/.env`；`GW_ADMIN_TOKEN`/`GW_MASTER_KEY` 每轮随机生成，
  不继承调用方的 `GW_*` 变量。
- **日志**：默认设置 `GW_LOG_MAX_BYTES=1`，让 gateway 跳过写模块旁 `.data/gateway.log`；
  测试日志从子进程 stdout/stderr 的有界缓冲读取（`gateway.logs()` / `gateway.logsTail()`）。
  注意：在 clean checkout 上，`server.mjs` 在大小守卫之前仍会 `mkdir` 空的
  `cloud/dev-gateway/.data/` 目录（已 gitignore，无日志写入）；这是被测服务的现有行为，
  修复需要改 `cloud/**`，不在本任务范围。

### 主要 API

| 成员 | 说明 |
|---|---|
| `start()` / `stop()` | 启动 / 幂等清理（失败抛 `GatewayCleanupError`） |
| `url` / `port` / `pid` / `running` / `dataDir` / `adminToken` | 运行时信息 |
| `request(method, path, { token, body, headers, timeoutMs })` | 本地 HTTP helper，返回 `{ status, headers, body, raw }` |
| `health()` / `checkGate(token)` | `GET /health`、`POST /gate/check` |
| `seedAccount(email)` / `seedAccounts(emails)` | `POST /auth/login`，返回 `{ email, userId, token, expiresAt }` |
| `revokeSession(token)` | `POST /auth/logout`（204） |
| `injectUnauthorized()` | 返回固定非法令牌，供 `/gate/check` 断言 401 |
| `injectRevokedToken(email)` | 种子账号 → logout → 返回已撤销令牌，断言 401 |
| `injectQuotaExceeded(userId)` / `clearQuotaExceeded(userId)` | 经 admin API 设置/清除 `daily_quota_override`，驱动 402/200 |
| `injectSuspended(userId)` / `clearSuspended(userId)` | admin override `status=suspended/active`，驱动 403 `reason=suspended` / 200 |
| `injectBanned(userId)` | admin override `status=banned`，驱动 403（reason 过渡期为 `banned` 或 `suspended`） |
| `revokeUserSessions(userId)` | admin API 撤销该用户全部会话，供 401/重新认证场景 |
| `logs()` / `logsTail(n)` | 有界 stdout/stderr 日志 |

`createGatewayHarness` 还支持 `repoRoot`、`port`、`startupTimeoutMs`、`stopTimeoutMs`、
`killTimeoutMs`、`portCloseTimeoutMs`、`maxStartAttempts`、`env`、`keepDataDir`、`dataDir`、
`dailyQuota`、`adminToken`、`masterKey`、`requestTimeoutMs`、`logMaxLines`、`logMaxBytes`、
`suppressGatewayFileLog`。完整注释见文件头。

## 3. macOS 应用编排器

### 启动与自检

```bash
# 已构建 E2E 版 .app（推荐，跳过构建）
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/helpers/app_harness.mjs --self-check

# 未设置 BINDER_E2E_APP_BIN：按附录 B 自动构建
node tests/e2e/helpers/app_harness.mjs --self-check
```

自检启动真实 `.app`，等待控制桥 `/health` 的 `ready === true`，执行 `ping`/`getProbe`，
再停止并校验进程组、控制端口与临时 `BINDER_DATA_DIR` 均已清理。

自动构建命令（`app_harness.mjs` 内部使用，等价于
`VAL-PRE-HUMAN-SIM-01.md` 附录 B 的规避方案）：

```bash
VITE_E2E_HARNESS=1 \
CARGO_PROFILE_RELEASE_STRIP=none \
CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP=none \
CARGO_INCREMENTAL=0 \
npx tauri build --bundles app --no-sign --ci --features e2e-harness
```

> `--features e2e-harness` 只编入 Rust 控制桥；前端必须同时以 `VITE_E2E_HARNESS=1` 构建，
> 否则 `e2eProbe` 不会安装、不会调用 `e2e_bridge_ready`，`/health` 会一直 `ready:false`。
> 构建产物位于 gitignore 的 `src-tauri/target/**`，不属于交付文件。

### 隔离参数

应用启动时由编排器显式注入，不继承调用方的 `BINDER_*`：

| 变量 | 值 |
|---|---|
| `BINDER_DATA_DIR` | 独立 `mkdtemp` 临时目录（workspace.db / doc-runtime 隔离），`stop()` 后删除 |
| `BINDER_ACCT_STORE` | `memory`（不触碰真实 macOS Keychain） |
| `BINDER_E2E_CONTROL_PORT` | 自动分配的空闲 `127.0.0.1` 端口 |
| `BINDER_E2E_CONTROL_TOKEN` | 每轮随机 token，所有 `/health`、`/cmd` 请求必须带 `x-e2e-token` |

### 控制桥命令

`app.cmd(op, args)` 发送 `POST /cmd`，返回 `result`；失败抛出 `AppCommandError`（含 status/code）。

| op | 用途 |
|---|---|
| `ping` | 返回 `{ pong, url, title }` |
| `getProbe` / `clearProbe` | 读取/清空 `cspViolations`、`errors`、`rejections` |
| `pushDialogPath` | 向 workspace 目录选择队列压入路径（替代原生文件对话框） |
| `click` / `type` | 以选择器触发 DOM 点击 / 受控输入；默认跳过不可见节点 |
| `insertText` | 向 CodeMirror 6 / ProseMirror / input 插入文本（优先 `execCommand`，保持编辑器状态） |
| `key` | 派发 keydown/keyup（支持 meta/ctrl/alt/shift；`global:true` 可打到窗口快捷键） |
| `setChecked` | 对 checkbox 设置 checked 并派发 input/change（React 受控开关可靠触发） |
| `query` | 返回选择器命中数量与元素摘要 |
| `waitForSelector` | 轮询选择器可见性，超时抛 `E2E_SELECTOR_TIMEOUT` |

主要成员：`start()` / `stop()`、`url` / `port` / `pid` / `dataDir` / `running`、
`bundlePath` / `bundleVersion` / `bundleBuildVersion` / `bundleIdentifier`、`health()`、
`request()`、`cmd()`、`ping()`、`getProbe()`、`pushDialogPath()`、`waitForSelector()`、`query()`、
`logs()` / `logsTail()`。`stop()` 幂等：`SIGTERM → SIGKILL` 进程组、端口关闭、进程组消失、
临时目录删除，任一失败抛 `AppCleanupError`；模块被异常终止时通过 `exit` 守卫同步强杀进程组并删临时目录。

## 4. 冷启 / CSP / 版本切片

```bash
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/specs/sys-cold-start.e2e.mjs
```

校验：控制桥 ready 时间（默认上限 30s，当前环境约 0.5–0.7s）、`CFBundleShortVersionString`
（默认 `0.1.0`）、bundle identifier、`tauri://localhost`、欢迎页与空 recent 状态、
`getProbe` 的 CSP/errors/rejections 三空、退出清理。可用 `BINDER_E2E_EXPECTED_VERSION` 覆盖版本期望。

## 5. 网关 401 / 402 / 403 矩阵

```bash
node tests/e2e/specs/gw-gate-auth-matrix.e2e.mjs
```

覆盖：种子账号 200、缺失/非法/已撤销令牌 401、额度耗尽 402、`suspended` 403、`banned` 403
（banned 与 suspended 的 reason 正在并行收敛，spec 接受过渡期两种 reason）、清除后恢复 200，
以及 gateway 进程/端口/`GW_DATA_DIR` 清理。

## 6. workspace 烟测用例

```bash
node tests/e2e/specs/sys-smoke-workspace.e2e.mjs
```

流程：生成 9 类语料临时 workspace → 启动 gateway 并种子账号 → 启动 E2E `.app` → `ping` →
`getProbe` 三空 → `pushDialogPath` → 点击欢迎页打开 workspace → `waitForSelector` 断言
`[data-ui-target="workbench-root"]`、`[data-ui-target="file-tree"]`、`[data-ftn-path="standard.docx"]`
→ 二次 probe 三空 → 双编排器与临时 workspace 清理。

## 7. 编辑 / 冲突 / 移除切片

```bash
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/specs/ws-save-conflict-remove.e2e.mjs
```

流程：打开语料 workspace（额外生成 `small.txt`）→ 编辑 `.md`（ProseMirror）与 `.txt`（CodeMirror 6）→
外部追加磁盘内容 → 保存 → 断言 `保存冲突确认` 对话框 → `覆盖保存` → 校验写入的是 in-app 内容、
外部字节未被静默保留。`.html` 通过“分屏源码”进入 CodeMirror 编辑，外部改写后保存会显示
“磁盘内容已在打开后变化，请确认覆盖或重载”，且**不会静默覆盖**；当前 HTML 宿主没有覆盖按钮，
因此用例关闭时显式放弃草稿（这是产品现状，不是测试跳过）。

随后：关闭 workspace（含草稿放弃）→ 从最近列表软隐藏（`.binder` 与文档保留）→ 重新打开并关闭 →
彻底删除本地工作区数据（`.binder` 删除、用户文档保留）。退出后校验 app 进程/端口/临时目录清理。

## 8. 云端鉴权 / Agent / 遥测切片

```bash
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/specs/cloud-auth-agent.e2e.mjs
```

流程：`gateway_harness` 启动本地 dev-gateway → app 以 `BINDER_GW_URL=<gateway>` 启动
（仅 e2e-harness 编译特性允许本地 HTTP）→ 设置页触发 dev 自动登录，校验网关 session 与
“开发模式/已认证”UI → 在“隐私与关于”里切换 Strict Opt-in 遥测（UI + 隔离偏好文件均验证开启/关闭）
→ admin override 注入额度 0，发送 Agent 消息，断言 402 错误“额度已用尽”且无静默成功 →
网关侧撤销 token 断言 401/reauth_required。

隔离：`BINDER_DATA_DIR`、`BINDER_TELEMETRY_CONFIG_PATH`、`GW_DATA_DIR`、端口与 token 均为临时值；
不写用户真实 `~/.binder/telemetry_opt_in.json`。

> 本地网关没有 provider key，Agent 只验证门禁/请求/用户消息与错误呈现，不验证真实模型流式内容。
> 正式 Release（无 `e2e-harness` feature）仍强制 HTTPS 且拒绝 localhost/回环。

## 9. 9 类格式打开冒烟

```bash
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/specs/formats-open.e2e.mjs
```

顺序打开 `standard.docx` / `standard.pptx` / `standard.xlsx` / `minimal.pdf` / `image.png` /
`standard.epub` / `self-contained.html` / `mermaid-latex-code.md` / `large.txt`，断言：

| 格式 | host |
|---|---|
| docx | `[data-testid="docx-preview"]` 且含 fixture 文本 |
| pptx | `[data-testid="pptx-preview"]` 且含 fixture 文本 |
| xlsx | `[data-testid="sheet-readonly-preview"]` |
| pdf | `iframe.prv-frame` |
| png | `img.prv-image` |
| epub | 显式“暂不支持内置阅读 EPUB”提示（产品边界，不伪造阅读器） |
| html | `iframe.ed-html-stage-iframe` |
| md | `.ProseMirror` 且含 fixture 文本 |
| txt | `.cm-content` |

每个文件打开前后 `clearProbe`，断言 CSP/errors/rejections 三空；退出后校验 app 进程/端口/
临时目录清理。该 spec 已纳入 `run_e2e.mjs`/CI。

## 10. 工作区切换

```bash
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/specs/ws-switch-workspaces.e2e.mjs
```

生成 A/B 两个 corpus workspace 并各放一个唯一 marker 文件；打开 A → 菜单“打开其他文件夹…”（dialog
队列消费 B）→ 断言 B marker 出现、A marker 消失 → 菜单 recent 切回 A → 断言反向投影；最后
CSP/errors/rejections 三空，app 进程/端口/临时 A/B 目录全部清理。

## 11. Shell 命令面板 / 快捷键速查

```bash
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/specs/shell-palette-shortcuts.e2e.mjs
```

真实全局快捷键驱动：`⌘⇧P` 打开命令面板 → 过滤“设置”并执行（挂载 SettingsModal）→ 关闭；
再次打开后 Esc 关闭；`⌘/` 打开快捷键速查（断言包含命令面板/保存快捷键）→ 焦点留在面板后 Esc 关闭；
CSP/errors/rejections 三空，app 进程/端口/临时目录清理。

## 12. 统一 runner

```bash
# 全量顺序执行
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  npm run test:e2e

# 只跑文件名含 cold/auth 的 spec，重复 2 轮
npm run test:e2e -- --only=cold,auth --repeat=2

# 显式 JSON 路径（默认写 tests/e2e/artifacts/latest.json + 时间戳副本）
npm run test:e2e -- --json=/tmp/e2e.json
```

- 顺序执行、单 spec 默认 5 分钟超时；超时对 spec 进程组 `SIGKILL`；
- 任一失败继续执行其余 spec，最终退出码非 0；
- JSON 包含每 spec 的 exit code、signal、timedOut、duration、输出尾部与总汇总；
- `tests/e2e/artifacts/` 已 gitignore，可直接被 CI 上传；
- `--list` 查看发现结果。

## 13. CI（nightly / 手动，暂不设 PR 硬门）

工作流：[.github/workflows/e2e-macos.yml](../../.github/workflows/e2e-macos.yml)

- `workflow_dispatch`（可填 `specs` 子串只跑部分用例）+ 每天 16:00 UTC nightly；
- `macos-latest`：Node 22、Rust stable、cargo 缓存、`npm ci`；
- 用附录 B 规避命令构建 E2E `.app`（`--features e2e-harness` + `VITE_E2E_HARNESS=1`），
  校验二进制包含 `BINDER_E2E_CONTROL_PORT`；
- 运行 `npm run test:e2e`，失败时尝试 `screencapture`；
- 始终上传 `tests/e2e/artifacts/`（JSON/截图），保留 14 天。

> 稳定 2 周后再把该 workflow 设为 PR 必过。GitHub Hosted macOS 的 WindowServer/WKWebView
> 可达性尚未在本机验证，首次 workflow 运行需人工确认。
>
> 注意：E2E 构建（`VITE_E2E_HARNESS=1`）会把带探针的产物写入 `dist/`。之后若要发布/审计，
> 必须重新执行不带该环境变量的 `npm run build`；否则 `scripts/audit_release_artifacts.mjs`
> 会正确报告 `__BINDER_E2E_`/`e2e:command` 泄漏。CI 的 E2E job 与发布 job 相互独立。

## 14. 验收命令

```bash
node tests/e2e/fixtures/generate_corpus.mjs /tmp/binder-e2e-fixture-check
node tests/e2e/helpers/gateway_harness.mjs --self-check
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  npm run test:e2e
node tests/e2e/tools/check_format_csp.mjs
npx vitest run src/services/systemRuntime.test.ts
npm run test:inventory
npm run test:plan -- --files tests/e2e/specs/sys-cold-start.e2e.mjs
npx tsc --noEmit
npm run test:governance
npm run governance:audit
```

## 15. 治理边界与已知缺口

- 当前 E2E 演进由多个授权 Scope 组成：QA-E2E-02（tests/e2e + E2E workflow）、
  QA-E2E-03（test-only `e2eProbe` + 单测）、QA-E2E-04（e2e-harness 本地网关边界 +
  cloud 切片）、QA-E2E-05（测试治理注册 + `test:e2e`）。均不改业务逻辑、生产 CSP、
  云服务端代码或控制文档。
- 正式 Release（无 `e2e-harness`）仍强制 HTTPS/非回环；本地 `http://127.0.0.1` 只在
  e2e-harness 编译产物中作为 dev fixture；生产安全由单测与 release artifact audit 守护。
- `governance:audit` 的 worktree ownership 依赖各任务 Scope；其他会话的未提交文件必须由各自
  Scope 认领后 audit 才能全绿，E2E 组不代签。
- `tests/e2e/specs/**/*.e2e.mjs` 已于 QA-E2E-05/CORE-01 登记到
  `.governance/test-governance.json`：`frontend_roots` 含 `tests/e2e`、layer=`integration`、
  CORE `test_globs` 含 `tests/e2e/specs/**/*.e2e.mjs`，CORE 测试文件预算 2→7。
  `test:inventory` 能发现 5 条 spec；`test:plan` 对 E2E spec 直接路由到
  `node tests/e2e/run_e2e.mjs --only=<spec>`，不会错误地交给 vitest。
  注意 E2E spec 需要真实 `.app`/端口/工作区，`test:related` 的 E2E 命令仅在具备
  `BINDER_E2E_APP_BIN` 或预构建 E2E `.app` 时可直接执行。
- 生成器只做结构/CRC/XML 良构校验；PPTX/XLSX 未在 Microsoft Office/LibreOffice 中原生打开，
  PDF 不是 PDF/A，EPUB 未跑 epubcheck。
- 应用烟测依赖 macOS WindowServer/WKWebView；纯 SSH/无图形会话环境无法验证窗口渲染。
- 原生菜单/红绿灯/系统弹窗/IME 仍为 DEFERRED，`AXIsProcessTrusted=false` 时不伪造 PASS。
- FINDING-CSP-EVAL-01 已由 ED-CSP-EVAL-01 修复（关闭态不再提前执行函数图像预览 +
  CSP-safe 表达式求值；未放宽 CSP）。`formats-open.e2e.mjs` 已断言 9 类格式三空，
  `check_format_csp.mjs` 保留为快速诊断工具。记录见 [FINDINGS.md](FINDINGS.md)。
