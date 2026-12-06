# Issue Trace · AG-MAP-ENGINE-02 — 地图资产跨格式落点（M2：PPTX + HTML）

| 项 | 内容 |
|---|---|
| 状态 | READY（自动化通过；真实窗口未验证） |
| 严重级别 | P1（能力缺口；无用户数据风险） |
| 发现来源 | 2026-12-03 人类确认「继续下一步」；G3 计划 `WP-MAP-03` |
| 影响模块 | AG / ED / DOC |
| 人类确认 | YES（承接 AG-MAP-ENGINE-01 已确认 Scope 与人类「继续下一步」指令） |

## 1. 用户可见症状

M1 的地图资产目前只能插入 DOCX；PPTX 与 HTML 无法直接复用同一张地图，模型需要手工拼图片或无法插入。

## 2. 入口点

`visual.render_map` → 资产 `relPath` → PPTX：`propose_edit(operation="slide_ops", ops=[{kind:"insertPicture", sourceRelPath}])`；HTML：`html_edit(operations=[{op:"embed_image", sid, position, sourceRelPath}])`。

## 3. 相关规则

- BR-AG-DATA-021（地图渲染与合规）
- BR-AG-VERIFY-003（动作策略分级）
- BR-ED-DATA-010 / BR-CORE-STATE-001（HTML-UDE 原子事务）
- X-FORBID-004（工作区边界）、X-FORBID-006（内容修改经 Diff Edit）

## 4. 相关链路

AG-ACTION-ENGINE → AG-TOOL → ED-EDIT（HTML-UDE）/ DOC（PPTX 候选会话）

## 5. 生产者块

- `BR-AG-DATA-021-RB-AG-AG-MAP-001` / `-API-...-002` 位于 `src-tauri/src/map/`、`src-tauri/src/ag/action_providers/mod.rs`
- `BR-ED-DATA-010-DATA-ED-ED-EDIT-163` 位于 `src/htmlUde/ops.ts`

## 6. 消费者块

- PPTX：`src-tauri/src/doc/pptx_routes.rs`（InsertPicture DTO → PptxOp）与 `pptx_session.rs`
- HTML：`src/services/uiAgentBridge.ts`（html_ude_stage）→ `src/htmlUde/ops.ts`

## 7. 路径上的空规则块

无新增 `rules: []` 块。

## 8. boundary 假设

- 资产读取仅在 workspace 内；不读文档正文、不访问网络。
- HTML `embed_image` 只把已授权资产转为自包含 data URL，不引入远程图片。

## 9. 运行时假设

- PPTX `insertPicture.sourceRelPath` 已由 `resolve_active` 校验工作区边界。
- HTML 事务仍为原子暂存（`html_ude_stage`），不直接写盘。

## 10. 疑似不变量破坏

- 不破坏「内容修改经 DiffCard」：PPTX 仍走候选批次 + 最终卡；HTML 仍走 Diff Edit。
- 不破坏 HTML 源码无损：新增操作经既有补丁事务，不重写未触及区段。

## 11. 验证计划

- PPTX：以渲染资产为 `sourceRelPath` 的 `insertPicture` 批次提交成功，媒体部件写入候选包。
- HTML：`embed_image` 经桥接展开为 `insert_html` + data URL；无网络请求；超限/未知资产返回结构化错误。
- `cargo test --lib`、`npx vitest run` 相关定向、`governance:audit`。

## 范围结论

允许修改：

```
.governance/active_scope.json
.governance/issues/AG-MAP-ENGINE-02.md
src-tauri/src/ag/action_providers/mod.rs
src-tauri/src/ag/html_ude_tools.rs
src-tauri/resources/prompts/format/html.md
src/htmlUde/types.ts
src/services/uiAgentBridge.ts
src/services/agRuntime.test.ts（embed_image 展开回归）
scripts/test_governance.test.mjs（AG 前端测试计数同步）
docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md
docs/01_modules/AG/A-AG-X-L-06_统一应用动作引擎开发计划.md
```

禁止修改：ADU/ADP/AGENTS/CLAUDE/APC/governance.config.json、docs/research/**、用户文档与数据库。

## 实施与验证（2026-12-03）

- PPTX：复用既有 `slide_ops.insertPicture`，`sourceRelPath` 由 `resolve_active` 在工作区解析并读取字节（`pptx_routes.rs:535`）；`visual.render_map` 响应新增 `insertHints.pptx` 模板（EMU 坐标、slidePart 提示）。
- HTML：`html_op_catalog` 新增 `embed_image`（14 项）；UI 桥在 `html_ude_stage` 前把 `embed_image` 展开为 `insert_html` + 自包含 data URL（≤8MB、仅 `image/*`、拒绝远程/data URL/blob），失败返回 `HTML_UDE_EMBED_IMAGE_FAILED`。
- 提示词：`format/html.md` 增加“地图先 render_map 再 embed_image”的工艺指引；`visual.render_map` 的 summary 与 `insertHints` 覆盖 DOCX/PPTX/HTML。

验证：

- `npx vitest run src/services/agRuntime.test.ts`：新增 2 项（展开成功 / 拒绝远程与超限）通过，文件 106 项。
- `npx tsc --noEmit`：exit 0。
- `cargo test --lib`：792 passed / 8 failed（均为既有债务，零新增）；`html_ude_tools` 目录计数断言同步 13→14。
- `governance:generate` / `audit`：11 条既有 finding，新增 0；`test:governance` 29/30（既有 ED 预算失败）。

未验证/待办：

- 真实窗口：PPTX `insertPicture(sourceRelPath)` 与 HTML `embed_image` 的端到端插入/保存/重开尚未人工执行（PPTX 复用既有能力，仅核对代码路径）。
- M3（HTML 离线交互地图）未实现；中国省级（M4）不交付。
