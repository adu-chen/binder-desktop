# E2E 用例目录（待落地）

本目录预留给后续 E2E 用例（`*.e2e.mjs` / `*.spec.mjs`），当前只建立目录契约，不放置半成品用例。

## 约定

1. **一个用例文件只负责一条用户路径**，文件名使用 `[模块]-[路径].e2e.mjs`，
   例如 `ed-docx-open-save.e2e.mjs`、`gw-gate-401-402.e2e.mjs`。
2. 用例启动前通过 `../helpers/gateway_harness.mjs` 拉起独立网关，使用自动分配端口与
   临时 `GW_DATA_DIR`；不得连接开发者本机 8787 端口或复用 `.data/` 数据库。
3. 文档语料一律由 `../fixtures/generate_corpus.mjs` 在运行时生成到临时目录，
   不把二进制语料提交进仓库。
4. 用例必须在 `finally` 中调用 `harness.stop()`；失败时同样清理，禁止留下网关进程或临时目录。
5. 断言失败必须输出可定位信息（HTTP 状态、响应体、文件路径、进程 pid/端口）。
6. 新增用例后需要同步评估是否登记到 `governance.config.json.test_governance_path`
   指向的测试治理注册表；在此之前本目录不进入 `test:inventory` 发现根（见
   `../README.md` 的「治理边界」）。
