# E2E 用例目录

本目录存放可执行的 E2E 用例（`*.e2e.mjs`）。当前有：

| 用例 | 覆盖 |
|---|---|
| `sys-cold-start.e2e.mjs` | 冷启到控制桥 ready、bundle 版本 0.1.0、欢迎页空态、CSP/errors/rejections 三空、退出清理 |
| `gw-gate-auth-matrix.e2e.mjs` | 网关 200 / 401（缺失/非法/撤销）/ 402 额度 / 403 暂停与封禁 / 恢复 200 |
| `sys-smoke-workspace.e2e.mjs` | macOS 真机 workspace 烟测：控制桥 ping/getProbe → 打开语料临时目录 → 核心工作区 DOM 就绪 → 全链路清理 |
| `ws-save-conflict-remove.e2e.mjs` | 编辑 md/txt/html → 外部改写 → WS_SAVE_CONFLICT → md/txt 覆盖裁决；软隐藏/彻底删除工作区 |
| `cloud-auth-agent.e2e.mjs` | 本地网关 dev 登录 → 402 额度错误 → Agent 最小消息 → 401/reauth → Strict Opt-in 遥测 |
| `formats-open.e2e.mjs` | 9 类格式 host 挂载 + 零 CSP/errors/rejections；含 EPUB 显式不支持边界 |
| `ws-switch-workspaces.e2e.mjs` | A/B workspace 菜单切换、dialog 队列消费、文件树投影、probe 三空与清理 |
| `shell-palette-shortcuts.e2e.mjs` | Mod+Shift+P 命令面板过滤/执行/关闭；Mod+/ 快捷键速查；probe 三空 |

## 约定

1. **一个用例文件只负责一条用户路径**，文件名使用 `[模块]-[路径].e2e.mjs`，
   例如 `ed-docx-open-save.e2e.mjs`、`gw-gate-401-402.e2e.mjs`。
2. 需要网关时通过 `../helpers/gateway_harness.mjs` 拉起独立网关，使用自动分配端口与
   临时 `GW_DATA_DIR`；不得连接开发者本机 8787 端口或复用 `.data/` 数据库。
3. 需要桌面端时通过 `../helpers/app_harness.mjs` 启动 E2E 版 `.app`，使用自动分配控制端口、
   独立 `BINDER_DATA_DIR`、`BINDER_ACCT_STORE=memory` 与随机 `BINDER_E2E_CONTROL_TOKEN`；
   `BINDER_E2E_APP_BIN` 可复用已构建产物。不得复用用户现有 workspace 数据或真实 Keychain。
4. 文档语料一律由 `../fixtures/generate_corpus.mjs` 在运行时生成到临时目录，
   不把二进制语料提交进仓库。
5. 用例必须在 `finally` 中调用各 `harness.stop()`；失败时同样清理，禁止留下应用/网关进程、
   控制端口或临时目录。
6. 断言失败必须输出可定位信息（HTTP 状态、响应体、文件路径、进程 pid/端口、失败选择器）。
7. `tests/e2e/specs/**/*.e2e.mjs` 已登记为测试治理 `integration`/CORE 资产；新增 spec 会自动被
   `test:inventory` 发现，`test:plan` 会路由到 `node tests/e2e/run_e2e.mjs --only=<spec>`，
   不会被 `npm test`（vitest）执行。预算增长需同步更新 `.governance/test-governance.json`。
