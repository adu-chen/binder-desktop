# Binder E2E 测试脚手架（QA-E2E-PREP-01）

本目录是 Binder 的端到端（E2E）测试底座，当前只包含**可复用的语料生成器、网关编排器与目录契约**，
不包含具体业务用例。目录内代码只服务于测试，不进入 `src/` / `src-tauri/` 运行时。

## 目录结构

```text
tests/e2e/
├── README.md                     # 本文件：运行说明与契约
├── fixtures/
│   └── generate_corpus.mjs       # 确定性多格式语料生成器（9 类文件）
├── helpers/
│   └── gateway_harness.mjs       # cloud/dev-gateway 进程编排 + 账号/401/402 辅助
└── specs/
    └── README.md                 # 后续 E2E 用例目录契约（暂无用例）
```

## 前置条件

- Node.js **>= 22.5**（`cloud/dev-gateway` 使用内置 `node:sqlite`；当前验证版本 v23.11.0）。
- 仓库根目录已安装依赖（语料生成器复用根目录的 `jszip`，无需额外安装）。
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
| `logs()` / `logsTail(n)` | 有界 stdout/stderr 日志 |

`createGatewayHarness` 还支持 `repoRoot`、`port`、`startupTimeoutMs`、`stopTimeoutMs`、
`killTimeoutMs`、`portCloseTimeoutMs`、`maxStartAttempts`、`env`、`keepDataDir`、`dataDir`、
`dailyQuota`、`adminToken`、`masterKey`、`requestTimeoutMs`、`logMaxLines`、`logMaxBytes`、
`suppressGatewayFileLog`。完整注释见文件头。

## 3. 后续用例目录

`specs/` 当前只有目录契约，不放置半成品用例。新增用例的命名、隔离与清理约定见
[`specs/README.md`](specs/README.md)。

## 4. 验收命令

```bash
node tests/e2e/fixtures/generate_corpus.mjs /tmp/binder-e2e-fixture-check
node tests/e2e/helpers/gateway_harness.mjs --self-check
npm run governance:audit
```

## 5. 治理边界与已知缺口

- 本任务为 **TEST_ONLY**：新增 `tests/e2e/**`，并以 `.governance/scopes/QA-E2E-PREP-01.json`
  声明该目录在并行工作树中的归属（任务收口后归档）；不修改 `src/**`、`src-tauri/**`、`cloud/**`、
  `docs/**`、`package.json`、测试治理注册表与控制文档。
- `tests/e2e/**` **尚未登记**到 `.governance/test-governance.json` 的 `frontend_roots` /
  `executable_globs` / 模块 `test_globs`，因此 `test:inventory` 不会发现本目录、
  `test:related --files tests/e2e/...` 也不会自动选择这些脚本。后续接入用例时需单独治理任务
  完成注册（含 owner/layer 与文件预算），不要在本目录内伪造测试资产归属。
- 生成器只做结构/CRC/XML 良构校验；PPTX/XLSX 未在 Microsoft Office/LibreOffice 中原生打开，
  PDF 不是 PDF/A，EPUB 未跑 epubcheck。真实消费者打开验证属于后续系统验证，不在本脚手架内声称完成。
- 网关自检使用真实 dev-gateway 进程，不依赖任何外部模型密钥；`/invoke/stream` 的供应商连通性
  不在本自检范围内。
