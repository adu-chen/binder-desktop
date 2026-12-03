# WP-HTML-UDE-FOUNDATION-01 · 独立 HTML 零信任定宽画布与 HTML-UDE 真值底座

状态：A。承接 `REQ-ED-031`、`REQ-PRV-008` 与跨模块协议 `A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md`，落地第一工作包（`WP-HTML-1`）：外部/内部 HTML 零信任安全分级沙箱、`src/htmlUde/` 真值内核（`ParseMap` 稳定 `sid` + 单文件 Vault 大体积 Base64/JSON 折叠 + `HtmlUdeOp` 原子补丁编译器 + 活跃/无头同构会话）、定宽纵向画布舞台与 CodeMirror 6 分屏源码双向定位。

## Phase Gate Check（ADP §3.1）

1. **当前任务 `governance_phase`**：`IMPLEMENTATION`（G1 `REQ-ED-031` / `REQ-PRV-008` / `REQ-AG-022` 与 G2 `A-SYS-I-P-07` / `BR-ED-DATA-010` / `BR-PRV-DATA-004` 已落盘并刷新 ADUS）。
2. **APC 前置门禁**：G1 需求与流程图、G2 技术设计规则与 `REQ_MAP` 已闭合；本文件建立 G3/G4 显式范围与测试归属。
3. **前置门禁是否满足**：满足（`REQ / REQ_MAP / STATE_MACHINE integrity: passed`，`orphan_rules: []`）。
4. **是否存在映射链阻断**：无（本次代码变更直接承接已注册 `BR-ED-DATA-010`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`；无新增未注册 `@GOV term_ref`）。
5. **当前 `task_type` 是否允许进入该 phase**：`CODE_CHANGE` 允许在人类将 `confirmation` 从 `PENDING` 确认为 `YES` 后进入修改。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   当前打开含 `<script>` 或自由布局的独立 `.html` 时，若未手工标注私有属性便整页锁死为只读预览、被迫退回无高亮裸 `<textarea>` 编辑；外部拷入的未知 `.html` 缺乏显式来源信任分级与截断/完整性核验；单文件内联大体积 Base64 图片或大型 JSON 数据集时源码编辑与上下文易卡顿膨胀。

2. **入口点**
   - 前端打开与恢复：`src/services/edService.ts::openDocument` / `restoreSessionSnapshots` → `src/components/ed/Editor.tsx`（`editFormat === "html_file"`）→ `src/components/ed/HtmlFileEditor.tsx`；
   - 预览与信任隔离：`src/services/prvService.ts::openHtmlPreview` → `src-tauri/src/prv/routes.rs::route_open_html_preview`（自定义协议 `binder-preview://localhost`）；
   - 会话适配与保存：`src/services/edSessionAdapter.ts` → `src/services/edService.ts::saveTextOrHtmlDocument` → `ws.save_doc`。

3. **相关规则**
   `BR-ED-DATA-010`、`BR-ED-DATA-002`、`BR-ED-STATE-001`、`BR-ED-STATE-003`、`BR-ED-VERIFY-001`、`BR-PRV-DATA-003`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`、`BR-CORE-STATE-003`、`BR-WS-DATA-001`、`X-FORBID-004`。

4. **相关链路**
   `WS-FS → ED-EDIT → PRV-VIEW`，保存走 `ED-EDIT → WS-SAVE`。

5. **生产者块**
   - `BR-ED-DATA-002-RB-ED-ED-EDIT-012, BR-ED-DATA-006-RB-ED-ED-EDIT-012` 位于 `src/services/edService.ts`
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-027` 位于 `src/components/ed/htmlSourceCodec.ts`
   - `BR-PRV-DATA-003-IO-PRV-PRV-VIEW-017, BR-PRV-DATA-004-IO-PRV-PRV-VIEW-017` 位于 `src-tauri/src/prv/routes.rs`

6. **消费者块**
   - `BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013, BR-ED-DATA-010-EFFECT-ED-ED-EDIT-013` 位于 `src/services/edService.ts`
   - `BR-CORE-STATE-001-EFFECT-ED-WS-SAVE-001, BR-CORE-STATE-003-EFFECT-ED-WS-SAVE-001` 位于 `src/services/edService.ts`
   - `BR-PRV-DATA-003-IO-PRV-PRV-VIEW-016` 位于 `src-tauri/src/prv/routes.rs`

7. **路径上的空规则块**
   既有入口无未分类 `rules: []` 块；本次新增 `src/htmlUde/` 纯算法辅助若不承载业务规则将明确归入 `UTIL` 或绑定 `BR-ED-DATA-010` 生产块，不遗留未分类空规则块。

8. **boundary 假设**
   - `document_snapshot=HtmlDiskSource`：磁盘保存真值始终是完整单文件 UTF-8 HTML 字符串；Vault 折叠句柄与预览临时注入的 `data-binder-sid` 仅存在于内存投影态，落盘前强制无损展开/剥离（假设成立并由单测锁死）。
   - `lifecycle_assumption=WorkspaceScopedPreviewSession`：工作区切换或标签关闭时立即销毁对应 `ComponentSession` 与 `HtmlSession`（假设保持成立）。

9. **运行时假设**
   - `caller_context=ActiveWorkspace`：所有 `.html` 读取、信任清单核验与预览子资源均经 `resolve_in_workspace` 守界（`X-FORBID-004`）。
   - `runtime_guard=ZeroTrustUntrustedDefault`：未命中 `.binder/html_trust.json` `(relPath, sha256)` 的外部或被篡改 HTML 默认强制 `trustMode="static"`（空 `sandbox=""` + 零外联 CSP），仅工作区受控创建或用户显式授权当前文件摘要后才进入 `sandbox="allow-scripts"`（仍禁 `allow-same-origin` 与一切 `connect-src` 外联）。

10. **疑似不变量破坏**
    - 风险 1：Vault 句柄折叠若在保存路径遗漏展开，会把 `binder-vault://` 占位符误写回磁盘 → 通过 `serializeHtmlUdeSession` 强制展开断言与往返字节等价测试防护。
    - 风险 2：新增 `src/htmlUde/**` 目录若未同步登记 `.governance/test-governance.json`，会触发 `TEST_SOURCE_OWNER_MISSING` → 本次同步在 `ED` 模块 `source_globs` 注册并将测试并入既有 `EditorCore.test.tsx` / `edRuntime.test.ts` / `prvRuntime.test.ts`（不新增额外测试文件，不扩大测试文件预算压力）。
    - 风险 3：旧版遗留富文本脏草稿（`LegacyHtmlDraft`）兼容性 → 保留既有恢复分支，不静默覆盖旧脏快照。

11. **验证计划**
    - 新增与更新覆盖条目（`// covers: BR-ED-DATA-010`、`// covers: BR-PRV-DATA-004`）：
      1. `ParseMap` 跨编辑稳定 `sid` 保持、HTML 实体偏移换算与 `HtmlUdeOp` 非重叠原子补丁往返（未改动区间逐字节 0 差异）；
      2. 单文件内联多 MB Base64 与大型 JSON 数据岛的 Vault 折叠/无损还原，以及缺少 `</html>` 闭合或摘要失配时的截断告警；
      3. 外部未知 `.html` 默认 `trustMode="static"`（`sandbox=""` + 禁脚本 CSP）打开与静态编辑可用性，以及显式信任授权切换为隔离沙箱运行态并随摘要变更自动失效；
      4. 定宽纵向画布档位切换（`840 / 1120 / 1280 / fluid`）与 CodeMirror 6 分屏源码双向 `sid` 定位同步；
      5. 活跃与后台无头 `HtmlSession` 的 `saveAllOpenDocuments` 保存与冲突保护。
    - 运行 `npm run test:plan -- --files ...`、`npm run test:related -- --files ...`、`npm run governance:generate` 与 `npm run governance:audit`。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - package.json
  - package-lock.json
  - .governance/test-governance.json
  - .governance/active_scope.json
  - .governance/issues/WP-HTML-UDE-FOUNDATION-01.md
  - src/htmlUde/**
  - src/components/ed/HtmlFileEditor.tsx
  - src/components/ed/htmlSourceCodec.ts
  - src/components/ed/Editor.tsx
  - src/components/ed/EditorToolbar.tsx
  - src/styles.css
  - src/services/edService.ts
  - src/services/edSessionAdapter.ts
  - src/services/prvService.ts
  - src-tauri/src/prv/mod.rs
  - src-tauri/src/prv/routes.rs
  - src-tauri/src/lib.rs
  - src-tauri/src/workspace/listing.rs
  - src/components/ed/EditorCore.test.tsx
  - src/services/edRuntime.test.ts
  - src/services/prvRuntime.test.ts
  - docs/00_core/A-CORE-C-R-01_ADUS.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src/docxEngine/**
  - src/docxUde/**
confirmation: YES
scope_reason: 落地 WP-HTML-1（独立 HTML 零信任安全分级沙箱、HTML-UDE ParseMap/Vault/Op 真值内核、定宽纵向画布舞台与 CodeMirror 6 分屏双向定位底座）。
```

## Expected Behavior

1. 工作区任意独立 `.html/.htm` 打开后进入宽度明确可控（`840 / 1120 / 1280 / fluid`）、高度纵向自然生长的定宽画布舞台，不再因包含 `<script>` 而整页锁死退回裸 `<textarea>`。
2. 外部拷入或摘要未登记的未知 `.html` 默认以零脚本静态安全态（`sandbox=""` + 阻断一切外联 CSP）呈现并提示安全状态，用户仍可在静态态检视结构、分屏编辑源码并无损保存；工作区新建或用户显式信任当前文件摘要后在无同源、零外联隔离沙箱中运行脚本；缺 `</html>` 或完整性摘要失配时显式提示截断/外部修改告警。
3. 单文件内联的大体积 Base64 图片与大型 JSON 数据集在内存与 CodeMirror 6 分屏源码中支持句柄折叠（Vault），画布与分屏源码按稳定 `sid` 双向定位，保存落盘无损还原且未改动区间逐字节不变。

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/components/ed/EditorCore.test.tsx src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`
- `cargo test --manifest-path src-tauri/Cargo.toml prv::`
- `npm run test:plan -- --files [actual_changed_files]`
- `npm run test:related -- --files [actual_changed_files]`
- `npm run governance:generate && npm run governance:audit -- --issue .governance/issues/WP-HTML-UDE-FOUNDATION-01.md`

## Task Runtime Report（ADP §6）

- **status**: `BLOCKED`（`WP-HTML-1` 自身全部交付物、自动化单测与 `@GOV`/ADUS 治理项已通过；因工作区存在并行 DOCX 收尾会话遗留的范围外编译与审计阻断项，按 `ADP SC-04` 如实标记 `BLOCKED`，未越界修改范围外文件）
- **changed_files（WP-HTML-1 实际改动）**:
  - `package.json`, `package-lock.json`, `.governance/test-governance.json`, `.governance/active_scope.json`, `.governance/issues/WP-HTML-UDE-FOUNDATION-01.md`, `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `src/htmlUde/types.ts`, `src/htmlUde/vault.ts`, `src/htmlUde/parseMap.ts`, `src/htmlUde/ops.ts`, `src/htmlUde/sessionStore.ts`, `src/htmlUde/index.ts`, `src/htmlUde/codePane.tsx`
  - `src/components/ed/HtmlFileEditor.tsx`, `src/components/ed/Editor.tsx`, `src/styles.css`
  - `src/services/edService.ts`, `src/services/prvService.ts`
  - `src-tauri/src/prv/routes.rs`, `src-tauri/src/lib.rs`
  - `src/components/ed/EditorCore.test.tsx`, `src/services/edRuntime.test.ts`, `src/services/prvRuntime.test.ts`
- **automated_tests（已实际运行）**:
  - `npx vitest run src/services/prvRuntime.test.ts src/services/edRuntime.test.ts`: **passed (74/74)**（`prvRuntime.test.ts` 10/10 + `edRuntime.test.ts` 64/64，含 3 项新增 `HTML-UDE` 引擎与出站守卫测试）
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`: **passed (10/10)**（含 7 项既有 HTML 回归 + 2 项新增 `WP-HTML-UDE-FOUNDATION-01` 定宽画布/零信任/CodeMirror 6 分屏折叠/ParseMap 原子事务测试）
  - `cargo test --manifest-path src-tauri/Cargo.toml prv::`: 此前 **passed (8/8)**（含 `html_zero_trust_defaults_external_to_static_and_invalidates_on_tamper`）；后续全量 `cargo test --manifest-path src-tauri/Cargo.toml` 被并行会话在 `src-tauri/src/lib.rs:621-639` 重复定义的 `sys_sync_ude_op_catalog` 阻断编译
  - `npx tsc --noEmit`: `WP-HTML-1` 全部范围文件 **0 errors**；范围外 `src/services/edUdeBridge.ts:211-213` 存在 3 处并行会话未收口类型错误
  - `npm run test:plan -- --files [...]`: **passed**（`src/htmlUde/**` 全部精确映射至 `ED` 模块，0 未映射源码）
  - `npm run governance:generate`: **passed**（658 `@GOV` 块、174 测试资产、1769 测试用例全部入库 ADUS，`unindexed_block_ids = []`，`orphan_rules = []`）
  - `node scripts/audit_taskflow_governance.mjs --issue .governance/issues/WP-HTML-UDE-FOUNDATION-01.md`: `WP-HTML-1` 自身文件 0 条 `@GOV`/`TERM`/`BOUNDARY_ABSTRACT` 违规；全仓审计因既有与并行会话遗留债务返回 `failed`
- **system_validation（真实桌面窗口验证）**: **not verified**（本会话未在真实 Tauri WKWebView 桌面窗口中目视实测分屏拖动、沙箱脚本点击与打印截图）
- **stop_conditions**:
  - `SC-04`: 范围外并行会话改动阻断全量编译与全仓审计：（1）`src-tauri/src/lib.rs:621-639` 重复定义 `sys_sync_ude_op_catalog` 导致 `cargo test` 编译失败；（2）`src/services/edUdeBridge.ts:211-213` TS 类型报错；（3）既有全仓 `governance:audit` 债务（`src-tauri/src/ag/action_providers/mod.rs` 未标注、`BR-AG-DATA-018` 无测试、`TEST_FILE_BUDGET_EXCEEDED`、4 个既有 `TEST_SOURCE_OWNER_MISSING` 文件、`src/docxEngine/styleCascadeResolver.ts` 与 `src/docxUde/catalogRegistry.ts` 重复块号及 `src/services/uiAgentBridge.ts` 规则未闭合）。
- **unresolved_items**:
  - 需人类或并行 DOCX 会话收口 `src-tauri/src/lib.rs:621-628` 冗余 `sys_sync_ude_op_catalog` 与 `src/services/edUdeBridge.ts:211-213` 后复跑 `cargo test` 与 `npx tsc --noEmit`。
  - 真实 Tauri WKWebView 桌面端交互验证待人工或 `WP-HTML-2` 联调时执行。
