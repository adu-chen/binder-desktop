# ED-HTML-1-2-LOSSLESS-OPS-01 · 无损双击编辑与算子/Schema 收口

状态：A。承接人类 2026-12-07《HTML 专项工作组 · Phase 1 止血与内核重构启动指令》单 1（P0-6），依据审计 `docs/research/binder-html-fullstack-audit-2026-12-07.md` §5 P0-6 与 §D1。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   - 双击含 `<span>/<a>/<strong>/<code>` 的段落并提交，子元素被拍平成纯文本，且无任何提示；保存后不可恢复。
   - 模型漏传 `html/text` 等必填字段时，源码出现字面量 `undefined`，且仍生成 DiffCard。
   - `str_replace` 命中 `<script>` 内字符串或 `data:...base64` 资产时静默改写，破坏脚本与内嵌图。
   - 无 `<style>` 的文档应用主题后，`<style>` 被插到 `<!DOCTYPE>` 之前。
   - 三处算子口径不一致（类型/目录 15、执行器 13、文档 14），模型与实现认知漂移。

2. **入口点**
   `src/htmlUde/ops.ts` `executeHtmlUdeOperations` ← `sessionStore.runHtmlUdeSessionTransaction`（UI）与 `edHtmlUdeBridge.stageHtmlEditTransaction`（Agent）。

3. **相关规则**
   `BR-ED-DATA-010`（独立 HTML 单真值无损编辑）、`BR-AG-DATA-018`（HTML 代理三原语）、`BR-AG-STATE-006`（Diff 提案）。

4. **相关链路**
   `ED-EDIT`（UI 直编）与 `AG-TOOL`（Agent 提案）。

5. **生产者块**
   `BR-ED-DATA-010-DATA-ED-ED-EDIT-163`（ops.ts 事务）；`BR-AG-DATA-018` 目录/校验块（html_ude_tools.rs）。

6. **消费者块**
   `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164`（sessionStore 落会话）、`BR-AG-STATE-006`（DE PendingDiff）。

7. **空规则块**
   无。改动全部落在既有规则覆盖的算子编译与参数校验路径。

8. **boundary 假设**
   - `set_text` 命中含子元素容器时默认 `FLATTEN_REJECTED`；仅 `allowFlattenChildren=true` 显式放行。
   - 保护区间 = `<script>` 元素源码区间 + 长度 ≥ 64 的 base64 data URI；`str_replace` 默认跳过。
   - 结构告警（parse5 `onParseError`、缺 `</html>`、混合换行）为**非阻断** `warnings`，不改变 `ok`。

9. **运行时假设**
   - parse5 二次解析仅用于结构告警，关闭 `sourceCodeLocationInfo` 以控制成本；不改变已生成的 `nextSource`。

10. **疑似不变量破坏**
    - 无。既有 `ok/nextSource/appliedPatches/nextRevision/errors` 契约不变，新增字段均为可选。

11. **验证计划**
    - `npx tsc --noEmit`
    - `npx vitest run src/services/edRuntime.test.ts -t "HTML"` + `src/htmlUde` 相关用例
    - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::html_ude_tools`
    - `npm run test:governance`

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - src/htmlUde/ops.ts
  - src/htmlUde/types.ts
  - src/htmlUde/envelope.ts
  - src/htmlUde/index.ts
  - src-tauri/src/ag/html_ude_tools.rs
  - src/services/edRuntime.test.ts
  - .governance/issues/ED-HTML-1-2-LOSSLESS-OPS-01.md
  - .governance/scopes/ED-HTML-1-2-LOSSLESS-OPS-01.json
  - .governance/active_scope.json
forbidden_files:
  - src/shell/Workbench.tsx
  - src/services/deService.ts
  - src/services/edService.ts
  - src/services/prvService.ts
  - src-tauri/src/prv/routes.rs
  - src-tauri/src/ipc/ui_bridge.rs
  - AGENTS.md / ADU.md / ADP.md
confirmation: YES
scope_reason: 算子层无损化与 Schema 收口（P0-6）。
```

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/services/edRuntime.test.ts -t "HTML"`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::html_ude_tools`
- `npm run test:governance`

## Task Runtime Report

- **task_id**: `ED-HTML-1-2-LOSSLESS-OPS-01`
- **status**: `IMPLEMENTED（待审阅）`。代码/类型/测试均实跑通过；`npm run test:governance` 唯一失败项为 ED 前端用例总数基线（652→657），按派单约束未改 `scripts/test_governance.test.mjs`，需 SYS 更新基线。
- **changed_files**:
  - `src/htmlUde/types.ts`（新错误码/告警/算子字段/ProbeReportV2 前置契约）
  - `src/htmlUde/envelope.ts`（新增：envelope 诊断 + apply + parse5 结构体检）
  - `src/htmlUde/ops.ts`（逐算子校验、FLATTEN_REJECTED、script/base64 保护、doctype 修复、default 拒绝、warnings）
  - `src/htmlUde/index.ts`（导出 envelope）
  - `src-tauri/src/ag/html_ude_tools.rs`（15 算子 JSON Schema、逐算子参数校验、catalog 文案）
  - `src/services/edRuntime.test.ts`（+2 用例）
  - 本 issue / scope / active_scope / ADUS
- **validation**:
  - `npx tsc --noEmit`：通过（0 error）。
  - `npx vitest run src/services/edRuntime.test.ts -t "HTML"`：通过（20/20，含新增 set_text 拍平拒绝、set_text_node 精准替换、未知/缺参算子显式报错、script 保护、无 `<style>` 插入位置、混合换行告警）。
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::html_ude_tools`：通过（2/2，catalog 15 + 校验契约）。
  - `npm run test:governance`：**失败（预期，基线待 SYS 调整）**：`inventory.assets[ED].test_count` 652→657。
  - `npm run governance:generate`：通过（ADUS 785 @GOV blocks，用例 2219）。
- **unresolved_items**:
  - `scripts/test_governance.test.mjs:220` 的 ED 前端用例总数基线需 SYS 从 652 调整到 657（+5：本单 2、单 2 共 3）。
  - 文档幽灵 `set_css_rule` 在 `docs/01_modules/SYS/html/A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md` 仍存在；该文档不在本单 allowed_files，按边界未改。
  - 执行器 13 + 桥接宏算子 2 = 15 的口径已在代码/目录/schema 对齐，TS 侧 `getHtmlOpCatalog.total` 仍为 13（既有测试断言），新增 `bridgeOperations/totalWithBridge` 显式暴露 15 口径。
