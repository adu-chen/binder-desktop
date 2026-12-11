# Binder E2E 路线图（E2E-ROADMAP-01）

> 维护者：E2E 工作组。本文只规划 `tests/e2e/**` 与 E2E 专用编排；业务代码、原生弹窗/Keychain、
> UI 定位契约与仓库级 CI 由对应并行工作组承接，E2E 组不代签。
> E2E 专用 workflow（`.github/workflows/e2e-macos.yml`）与 tests/e2e 治理注册已按人类授权由 E2E 组维护。

## 0. 当前基线（2026-12-10）

| 能力 | 状态 | 证据 |
|---|---|---|
| 确定性 9 格式语料 | DONE | `fixtures/generate_corpus.mjs`，字节级确定性 + JSZip/XML/PDF/PNG/EPUB 校验 |
| 网关编排 + 账号/401/402/403 | DONE | `helpers/gateway_harness.mjs`，18/18 自检；临时 `GW_DATA_DIR`、进程组清理 |
| macOS 应用编排 + 控制桥 | DONE | `helpers/app_harness.mjs`，`/health` ready、`/cmd`、`BINDER_DATA_DIR`/memory store/token 隔离、异常退出守卫 |
| Workspace 真机烟测 | DONE | `specs/sys-smoke-workspace.e2e.mjs`，13/13 检查；workbench/file-tree/docx DOM 断言 |
| E2E 构建入口 | DONE | 附录 B 命令 + `--features e2e-harness` + `VITE_E2E_HARNESS=1`；`app_harness` 未设置 `BINDER_E2E_APP_BIN` 时自动构建 |
| UI 稳定定位契约 | PARTIAL | 已有少量 `data-ui-target` / `data-ftn-path`；主链路区仍依赖类名/中文文案 |
| 冷启 + 版本 + CSP 切片 | DONE | `specs/sys-cold-start.e2e.mjs`，版本 0.1.0 / CSP 三空 / 清理 |
| 编辑/保存冲突/移除切片 | DONE（HTML 覆盖按钮待产品补齐） | `specs/ws-save-conflict-remove.e2e.mjs`；e2eProbe `insertText`/`key` + 单测 |
| 云端登录/402/401/遥测切片 | DONE（真实模型内容除外） | `specs/cloud-auth-agent.e2e.mjs`；e2e-harness 编译期本地网关放行 + 网关/遥测隔离 |
| 多格式打开冒烟（9 类） | DONE | `specs/formats-open.e2e.mjs`：9 host + 三空；CSP eval 由 ED-CSP-EVAL-01 修复 |
| 工作区切换（A/B） | DONE | `specs/ws-switch-workspaces.e2e.mjs`：菜单切换 + dialog 队列 + 文件树投影 |
| Shell 命令面板 / 快捷键 | DONE | `specs/shell-palette-shortcuts.e2e.mjs`：⌘⇧P 执行设置、Esc 关闭、⌘/ 快捷键速查 |
| 测试治理注册 | DONE | QA-E2E-05..08/CORE-01：8 条 spec 登记为 integration/CORE，预算 2→10 |
| 统一 runner | DONE | `run_e2e.mjs`：顺序/超时/repeat/JSON artifact |
| CI nightly/手动 | DONE（待首次运行确认） | `.github/workflows/e2e-macos.yml`：构建 E2E app + runner + artifact；PR 硬门待稳定后再开 |
| 完整验证矩阵（E2E-09） | IN_PROGRESS | `VALIDATION_MATRIX.md`：54 格式/29 能力/状态/视觉/数据/时序；已复现 XLSX 对比度 1.37、PPTX 编辑层样式重置；HTML iframe 验证盲区 |
| macOS 原生菜单/IME/窗口 | DEFERRED | 当前环境 `AXIsProcessTrusted=false`；属人工/辅助功能验证，不阻塞 WebView 主链路 |

## 1. 双通道架构（不套用 Web Playwright）

```text
通道 A（WebView 主链路，自动）
  Node E2E runner
    → app_harness（进程组 + BINDER_DATA_DIR + 控制端口/token）
    → WKWebView 内 e2eProbe（DOM 操作、探针、目录队列）
    → 真实 Rust IPC / SQLite / 生产 CSP / 真实 Release .app

通道 B（宿主原生交互，暂缓）
  macOS Accessibility / osascript / Swift XCUITest 小型驱动
    → native_menu 18 项、窗口红绿灯/缩放、系统弹窗、中文 IME
    → 前置条件：宿主获得辅助功能/屏幕录制授权；否则只登记 NEEDS_HUMAN
```

原则：
- 通道 A 是回归主力，必须在生产 CSP、真实 `.app`、真实 IPC 上跑，不用 mock 替代业务链路。
- 通道 B 只覆盖高频 10–15 条宿主场景，不追求全量；权限不具备时不伪造 PASS。
- 任一通道失败都必须留下可定位证据（pid/端口/选择器/HTTP 状态/应用日志/临时目录）。

## 2. 工作流与任务拆分

### E2E-02 框架加固 + 切片 A（DONE，2026-12-10）

- `specs/sys-cold-start.e2e.mjs`：启动 E2E `.app` → cold ready 约 0.5–0.7s → `CFBundleShortVersionString`
  0.1.0 → 欢迎页空态 → `getProbe` 三空 → 退出清理。
- `specs/gw-gate-auth-matrix.e2e.mjs`：200 / 401 / 402 / 403 suspended+banned / 恢复 200。
- `run_e2e.mjs`：顺序执行、5 分钟/spec 超时、repeat、JSON artifact、失败继续。
- `gateway_harness` 增补 `injectSuspended` / `injectBanned` / `clearSuspended`，自检 18/18。
- 验收：全量 3 spec 通过（约 8s），进程/端口/临时目录零残留；`test:governance` 通过。

### E2E-03 切片 B（DONE，2026-12-10；HTML 覆盖待产品补齐）

- `specs/ws-save-conflict-remove.e2e.mjs`：打开语料 workspace → 编辑 `.md`（ProseMirror）/`.txt`（CM6）
  → 外部改写 → 保存触发 `保存冲突确认` → 覆盖保存并校验磁盘；`.html` 经分屏源码编辑后外部改写，
  断言冲突提示且不静默覆盖（HTML 宿主暂无覆盖按钮，关闭时显式放弃草稿）。
- 软隐藏保留 `.binder`/文档；重新打开后彻底删除本地数据，校验 `.binder` 删除、文档保留。
- 依赖：已授权修改 test-only `e2eProbe`（`insertText`/`key` + 可见节点优先）并补单测。
- 遗留：HTML 覆盖/重载按钮属产品能力，E2E 不代签；待 FE/ED 补齐后可把“放弃草稿”升级为“覆盖裁决”。

### E2E-04 切片 C（DONE，2026-12-10；真实模型内容除外）

- `specs/cloud-auth-agent.e2e.mjs`：本地 dev-gateway 登录（app 自动 dev 会话）→ 设置页显示开发模式/已认证
  → Strict Opt-in 遥测开/关与隔离偏好文件 → admin override 额度 0 → Agent 消息出现 402 额度错误
  → 网关撤销 token 断言 401/reauth_required。
- 实现：e2e-harness 编译特性下允许 `BINDER_GW_URL=http://127.0.0.1:<port>`；生产 Release 仍强制 HTTPS。
- 遗留：本地网关无 provider key，未验证真实模型流式内容。

### E2E-05 CI 准入与治理注册（DONE；PR 硬门待稳定 2 周）

- `.github/workflows/e2e-macos.yml`：workflow_dispatch + 每日 16:00 UTC nightly；
  macos-latest 构建 E2E `.app`，运行 `npm run test:e2e`，上传 JSON/失败截图；暂不设 PR 硬门。
- QA-E2E-05/CORE-01：`tests/e2e/specs/**/*.e2e.mjs` 登记为 integration 层/CORE 测试资产，
  CORE 预算 2→7；`test:plan` 对 E2E spec 路由到 node runner（不经 vitest）。
- 待办：首次 GitHub Hosted macOS 运行确认 GUI/WKWebView；稳定 2 周后切 PR 必过。

### E2E-06 多格式打开冒烟（DONE，2026-12-10）

- `specs/formats-open.e2e.mjs`：9 类格式 host 挂载 + 每次打开 CSP/errors/rejections 三空；
  EPUB 断言产品显式“暂不支持内置阅读”提示，不伪造阅读器。
- ED-CSP-EVAL-01 修复了关闭态函数图像预览提前执行与 `new Function`；未放宽生产 CSP。
- `tools/check_format_csp.mjs` 保留为快速诊断，当前 9 类 failures=0。

### E2E-09 完整验证矩阵（IN_PROGRESS，2026-12-10）

- 新增 `VALIDATION_MATRIX.md`：54 格式 × 29 能力变体 × 状态/输入/环境/时序，分 B0–B11 块；
- 明确当前 8 条 spec 仅为 smoke；W1 先补 XLSX 单元格、PPTX 图形文本、HTML 光标三条 P0 业务链；
- 需先补 oracle 能力（rect/styles/caret/dblclick/screenshot/OOXML 解析），否则不得写 PASS。

## E2E-07 工作区切换（DONE，2026-12-10）

- `specs/ws-switch-workspaces.e2e.mjs`：A/B 两个真实 workspace 通过“打开其他文件夹…”与 recent
  菜单双向切换，断言文件树投影、dialog 队列消费、probe 三空与临时目录清理。
- 未覆盖跨 workspace 的编辑态/历史迁移细项，留作后续编辑链路用例。

### E2E-08 Shell 命令面板 / 快捷键（DONE，2026-12-10）

- `specs/shell-palette-shortcuts.e2e.mjs`：真实全局快捷键 ⌘⇧P 打开命令面板、过滤并执行“设置”、
  Esc 关闭；⌘/ 打开快捷键速查（动态 CommandRegistry）并 Esc 关闭；probe 三空。
- 未覆盖命令面板中的全部 18+ 命令与快捷键冲突矩阵；留作后续 Shell 覆盖。

### E2E-NATIVE 宿主原生通道（DEFERRED）

- 前置：人类给宿主授予辅助功能/屏幕录制权限；先做窗口枚举/截图/键盘注入 PoC。
- 通过后按 `native/` 独立目录、独立开关，默认跳过，不混入 WebView 回归。

## 3. 并行组派发清单

| ID | 承接组 | 内容 | 验收 |
|---|---|---|---|
| FE-01 | FE 各组 | 主链路 `data-testid` 契约（Shell / Workspace / Editor / Diff / PRV / Agent / Settings / Welcome） | 每控件唯一、语义稳定、不依赖文案/样式；提供选择器清单 |
| SYS-02 | SYS | 控制桥增补 `key`（快捷键/组合键）与必要的测试态只读探针；不改变生产行为 | E2E 可无原生弹窗完成保存/冲突/设置操作；生产 Release 零残留 |
| ACCT-01 | ACCT/SYS | e2e-harness 构建下允许 `BINDER_GW_URL=http://127.0.0.1:<port>`；生产仍强制 HTTPS | 本地网关可登录/门禁/Agent 链路；生产校验不变 |
| CORE-01 | CORE/TEST（E2E 已按授权执行） | `tests/e2e` 纳入测试治理注册表与 `npm run test:e2e` | DONE：5 条 spec 可见、E2E 路由到 node runner、预算 2→7 |
| OBS-01 | OBS/CI | 评审/接管 E2E workflow 的 runner 缓存、artifact 保留与仓库级流水线编排（E2E 已提供 `.github/workflows/e2e-macos.yml`） | 手动触发全绿；失败可下载证据；后续 nightly 稳定再切 PR 硬门 |
| NATIVE-01 | 人类 + E2E | 辅助功能授权后评估 osascript/XCUITest | 仅覆盖高频宿主场景，不阻断主链路 |

## 4. 推荐执行顺序

1. **E2E-02**（DONE）：runner + 冷启/CSP/版本切片 + 401/402/403 矩阵已跑稳。
2. **FE-01 / ACCT-01** 仍由并行组推进；SYS-02 的 key/insertText 已由 E2E 组按授权以 test-only 方式补齐。
3. **E2E-03**（DONE）：编辑/冲突/移除切片已通过；HTML 覆盖按钮作为产品遗留单独跟进。
4. **E2E-04**（DONE）：本地网关登录/402/401/Agent 门禁/遥测已通过；真实模型内容不在范围。
5. **E2E-05**（DONE）：CI nightly/手动 + 测试治理注册已完成；PR 硬门待 nightly 稳定 2 周。
6. **E2E-06**（DONE）：9 类格式零 CSP 冒烟已纳入 runner/CI。
7. **E2E-07**（DONE）：工作区 A/B 切换已纳入 runner/CI。
8. **E2E-08**（DONE）：Shell 命令面板/快捷键速查已纳入 runner/CI。
9. **E2E-NATIVE**：等授权；不阻塞主线。

## 5. 风险与约束

- **E2E 执行依赖真实环境**：`test:plan` 会把 E2E spec 路由到 `node tests/e2e/run_e2e.mjs`，
  但仍需 macOS `.app`/`BINDER_E2E_APP_BIN` 与本地网络；CI 由专用 workflow 提供该环境，
  普通 `npm test` 不执行 E2E。
- **并行构建竞态**：其他会话的 `tauri build` 会覆盖 release `Binder.app`，导致 E2E 二进制
  丢失 `BINDER_E2E_CONTROL_PORT`/e2e feature。稳定性/重复测试应使用独立副本路径；
  CI job 内无竞态。
- **Release 网关 HTTPS 硬校验**：本地 HTTP 网关在 e2e 构建中需显式测试放行；不得放宽生产。
- **多会话并行**：worktree ownership 依赖各 Scope；E2E 文件由 `QA-E2E-SMOKE-01`/后续 Scope 声明，
  其他未提交文件不由 E2E 组代签。
- **原生权限**：辅助功能未授权时，原生菜单/IME/系统弹窗只能登记 `NEEDS_HUMAN`，不伪造自动通过。
- **CSP 回归**：FINDING-CSP-EVAL-01 已修复并由 `formats-open.e2e.mjs` 守护；
  不得以放宽生产 CSP（`unsafe-eval`）替代安全求值。
- **构建成本**：E2E `.app` 构建约 2–3 分钟；CI 缓存与 `BINDER_E2E_APP_BIN` 复用是必需项。
