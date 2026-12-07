---
文档编号：AG-EMB-01
文档状态：A
负责模块：AG
文档职责：具身能力工作组首单（HAND-EYE / Wave 10）——注册渲染面契约术语并将分页几何真源依赖倒置为宿主主动注册
上游约束：ADU.md（§3.2 TERM、§4.4 codes、§6 Issue Trace）、ADP.md（§3.1 Scope Lock）、A-CORE-C-P-01_APC.md、A-AG-X-L-05_代理视觉与工作台具身能力开发计划.md（§6）
直接承接：.governance/scopes/AG-EMB-01.json、src/services/surfaceRenderContract.ts、src/services/surfaces/、src/services/pageGeometry.ts
使用边界：仅覆盖分页几何真源的依赖倒置与 TERM 注册；不改动 Diff Edit 写链、UDE 编解码、DE 裁决账本与 OBS/ENT 管线
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-EMB-01

## 1. 用户可见症状

无直接用户可见症状（架构重构 + 术语注册）。间接风险有两处：

1. `src/services/pageGeometry.ts` 主动 `import { getActiveEditor, getActiveEditorBinding }` 与 `paginationKey`
   并向 DOM 反向查询。任何新格式宿主（PPTX/XLSX/PDF）要接入统一分页真源，都必须回改具身层源码，
   依赖方向与 `AG-X-L-05 §6`「由工作台定义统一 SurfaceRenderContract」的演进方向相反。
2. 页面容器选择器 `[data-page-index], .doc-page, .docx-page, .pptx-slide-canvas`
   在 `pageGeometry.ts` 与 `visualCapture.ts::resolveTargetElement` 各维护一份，
   已经处于双源漂移状态：任一处新增格式类名，另一处不会同步，导致 L2 体检与 L3 截图对「第 N 页是哪一块」判断不一致。

## 2. 入口点

- `src/services/pageGeometry.ts` → `resolveDocumentPageGeometry()`
- `src/services/visualCapture.ts` → `resolveTargetElement()`（`targetKind === "page" | "slide"` 分支）
- `src/services/uiAgentBridge.ts` → `capture_visual` 的 autoOpen 渲染就绪等待（`requestAnimationFrame` 双击合批处）

## 3. 相关规则

- `BR-SYS-DATA-009`（L1/L2 数据真源一致性）
- `BR-SYS-VERIFY-002`（局部视觉捕获客观性）
- `BR-SYS-STATE-009`（反向 UI 桥接请求-回执）
- `BR-AG-DATA-017`、`BR-AG-VERIFY-002`（AG 侧只读感知与视觉核实）
- `X-FORBID-012`（严禁经 UI 总线绕过 Diff Edit 写正文/写盘）

## 4. 相关链路

`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`；治理侧 `GOV-AUDIT` → `ADUS-SYNC`。

## 5. 生产者块

- **当前无 @GOV 块**：`src/services/pageGeometry.ts` 全部导出块为历史未标注代码，
  是分页几何的唯一生产者（`PaginationSource` / `PageSlice` / `DocumentPageGeometry`）。
- 本次拆分后，生产者变为 `src/services/surfaces/*` 的三份宿主契约，并补
  `BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-007` 标注于 `SurfaceRenderContract` 注册表。

## 6. 消费者块

- `[BR-SYS-DATA-009-API-SYS-SYS-UI-BRIDGE-008, BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-008]`
  位于 `src/services/visualCapture.ts`（`captureVisualTarget`）
- `[BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-006]` 位于 `src/services/layoutAuditProbe.ts`（`runLayoutAudit`）
- `src/offscreen/OffscreenRendererApp.tsx`（经 `runLayoutAudit` 与 `visualCapture` 间接消费，`preferDomOnly: true`）
- `src/services/uiAgentBridge.ts`（`capture_visual` 操作分发）

## 7. 路径上的空规则块

- `pageGeometry.ts` 全部导出块当前 `rules: []` 且无 @GOV → triage 分类 `BLOCK_UNANNOTATED`（历史存量）。
- 本次拆出的宿主契约若保持未标注将继续扩大该存量；故由 `SurfaceRenderContract` 注册表承载一条
  `QUERY` 标注（`rules: BR-SYS-DATA-009`），其余 surfaces 为薄委托块，由该块覆盖（ADU §4.5 delegate）。

## 8. boundary 假设

- 路径上现有块未声明 `lifecycle_assumption=` / `document_snapshot=`。
- 新增 `SurfaceRenderContract` 的 `boundary` 声明
  `does_not=mutate_document_or_persist_state`，本次改动不改变该假设。
- `visualCapture` 既有 `does_not=invoke_os_screen_recording_or_mutate_document` 保持不变；
  改为经契约取目标元素后，仍然只读取 `getBoundingClientRect()`，不新增写副作用。

## 9. 运行时假设

- 路径上现有块未声明 `caller_context=` / `runtime_guard=`。
- 关键运行时前提：`resolveDocumentPageGeometry` 是**同步** API，被 `runLayoutAudit` 与
  `captureVisualTarget` 同步调用。因此契约注册必须是**导入期同步完成**，
  不得改为异步 `import()`——否则三处调用方需同步改签名，超出本单范围。
- `preferDomOnly: true`（离屏宿主传入显式 root）必须继续跳过活跃编辑器探测，
  不得因契约化而让离屏路径反向读取主窗口编辑器状态。

## 10. 疑似不变量破坏

- **重点保护区**：`rm-page-gap` / `rm-page-gap-gutter` 的物理边界锚定逻辑（与
  `Pagination.ts::syncPageBackdropsToRealGaps` 同源）、独立封面页不被切成扁条、
  78% CSS zoom 下的宽度归一化。以上逻辑本次**逐字搬运**进 `docxSurface.ts`，
  不得改写算法，仅改数据来源的组织方式。
- **重点保护区**：`pageCount` 必须与 `docx_inspect` 页数一致（契约二 F2/F3 基线）。
- 未发现其他不变量破坏风险：不触碰 Diff Edit 写链、UDE、DE 账本、OBS/ENT。

## 11. 验证计划

- 前端：`npx vitest run src/services/systemRuntime.test.ts src/components/ag/AgentUI.test.tsx`
  （现有 143 用例必须全绿；新增契约与迁移用例并入 `systemRuntime.test.ts`，不新增测试文件）
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::visual_self_check ag::ui_tools ipc::offscreen_renderer ipc::ui_bridge`
- 影响面：`npm run test:plan -- --files <changed_files>` 与 `npm run test:related -- --files <changed_files>`
- 治理：`npm run governance:generate`、`npm run governance:audit`
- 链路日志：`SYS-UI-BRIDGE` 捕获路径既有 `debug` 日志梯度不变；新增契约不引入静默 catch。
- triage：`BLOCK_UNANNOTATED` 存量不得因本单增加（新增块由 `QUERY` 标注覆盖）。

## 文件范围控制

- 允许修改的文件：见 `.governance/scopes/AG-EMB-01.json`。
- 禁止修改的文件：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / APC / governance.config.json；
  `src-tauri/src/ag/**`、`src/docxUde/**`、`src-tauri/src/de/**`、`src-tauri/src/obs/**`、`src-tauri/src/ent/**`。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版：具身能力工作组首单 Issue Trace（TERM 注册 + SurfaceRenderContract 依赖倒置） |
