# ED-HTML-3-2-PROMPT-OPS-PCG-01 · 工艺提示词、制片算子与治理收口

状态：A。承接 2026-12-08 Phase 3.2 派单。

## Issue Trace（压缩）

1. **症状**：`format/html.md` 仅 5 行、0/13 算子文档覆盖；缺 `create_scaffold`/`table_op`/`insert_image` 制片算子；三端词表 15/13/14 漂移；`A-SYS-I-P-07` 仍写幽灵 `set_css_rule`。
2. **入口**：`html.md`、`prompts.rs`、`html_ude_tools.rs`、`ops.ts`、`types.ts`、`edHtmlUdeBridge.ts`。
3. **规则**：`BR-AG-DATA-018`、`BR-ED-DATA-010`。
4. **链路**：`AG-TOOL`、`ED-EDIT`。
5. **生产者**：`BR-AG-DATA-018` 工具定义块。
6. **消费者**：`BR-AG-STATE-006` DE 提案。
7. **空规则块**：无。
8. **boundary**：新增算子全部走源码补丁与事务日志；`create_scaffold` 整篇替换、`table_op` 仅表格结构、`insert_image` 只接受工作区相对路径。
9. **运行时假设**：三端算子集合统一为 18 项，Rust schema/catalog/TS 类型/执行器/桥接目录一致。
10. **不变量**：不触碰 DOCX/XLSX/PPTX 与 SYS 冻结文件。
11. **验证**：`tsc`、Vitest parity、`cargo test --lib -- ag::html_ude_tools`、`prompts.rs` 契约单测。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files: [html.md, prompts.rs, html_ude_tools.rs, htmlUde/{ops,types,index}.ts, edHtmlUdeBridge.ts, A-SYS-I-P-07, 测试]
forbidden_files: [Workbench.tsx, deService/edService, prv/routes.rs, ADUS.md, scripts/test_governance.test.mjs, active_scope.json, xlsx/pptx]
```

## Task Runtime Report

- **task_id**: `ED-HTML-3-2-PROMPT-OPS-PCG-01`
- **status**: `IMPLEMENTED（待审阅）`
- **changed_files**:
  - `src-tauri/resources/prompts/format/html.md`（5 行 → 完整工艺规范，覆盖工具链/无损红线/信任边界/自检闭环）
  - `src-tauri/src/ag/prompts.rs`（新增 `html_craft_prompt_declares_ude_primitives` 契约单测）
  - `src-tauri/src/ag/html_ude_tools.rs`（18 算子 catalog/schema/校验 + parity 断言）
  - `src/htmlUde/types.ts` / `src/htmlUde/ops.ts`（`create_scaffold`/`table_op`/`insert_image` 执行与校验）
  - `src/services/edHtmlUdeBridge.ts`（TS 目录补 3 项，`total=16`、`totalWithBridge=18`）
  - `docs/01_modules/SYS/html/A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md`（删除 `set_css_rule`，对齐 18 算子与 `inspect/run/static` 信任档）
  - `src/services/edRuntime.test.ts`（+1 parity/算子用例）
- **validation**:
  - `npx tsc --noEmit`：通过（0 error）。
  - `npx vitest run src/services/edRuntime.test.ts`：通过 79/79（18 算子 parity + 三个新算子源码补丁）。
  - `cargo test --lib -- ag::html_ude_tools`：2/2（catalog 18、Schema/校验、parity 顺序断言）。
  - `cargo test --lib -- ag::prompts`：9/9（新增 html.md 原语/红线契约）。
- **验收对照**：
  1. `html.md` 明确 `html_op_catalog → html_inspect(overview/outline/query/read_node/runtime_probe) → html_edit` 工作流、`set_text_node` 无损红线、`str_replace` 禁改 script/base64、`inspect/run` 双档信任、编辑后 runtime_probe + needsSelfHeal 自愈。
  2. 三端 18 算子：TS 联合类型、执行器 16 + 桥接 2、Rust catalog/schema、TS 目录（16+2）一致；Rust 断言顺序 + Vitest 断言集合。
- **unresolved_items**:
  - `create_scaffold` 为整篇重建（覆盖现有内容），需调用方显式意图；未做“仅在空文档启用”的硬限制。
  - `table_op` 面向常规单 `tbody` 表格，嵌套/复杂 colspan 不做结构推断。
  - 派单写的 `docs/00_core/A-SYS-I-P-07*.md` 实际路径为 `docs/01_modules/SYS/html/A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md`，已按实路径修改。
  - `npm run test:governance` 当前 672（本单 +1），基线 669 待 SYS 统一更新。
