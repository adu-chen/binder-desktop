---
文档编号：CORE-ISSUE-DOCX-UPGRADE-W2A-QC-AND-CAPABILITIES-01
文档状态：A
负责模块：DOC / AG
文档职责：Binder DOCX 升级 Wave 2a（8 项写作级文档自动质检 doc.check_quality + AG 只读工具 check_document + BDocxCapabilityManifest 段落排版 style_ops 扩面）的 Issue Trace 与 Scope Lock
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-DOC-M-T-01_文档转换技术设计.md、A-SYS-I-P-04_BDocx代理编辑能力协议.md、A-AG-M-T-01_代理技术设计.md
直接承接：DOCX 升级 Wave 2a 实现与验证（W2b 的 EditQueue 多选区排队与长文流式起草另行独立切片）
使用边界：定义 Wave 2a 问题溯源、11 项 Issue Trace、Scope Lock 与验证计划；confirmation 为 PENDING 时不得修改任何业务代码文件
---

# Issue Trace & Scope Lock — DOCX-UPGRADE-W2A-QC-AND-CAPABILITIES-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `DOCX-UPGRADE-W2A-QC-AND-CAPABILITIES-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `VALIDATION` |
| `status` | `VALIDATION`（Wave 2a 自动化与本范围治理零违规；全仓 `governance:audit` 仅余工作树既有未提交 XLSX 规则 `OWNER_MISSING`） |
| `scope_mode` | `explicit` |
| `confirmation` | `YES`（2026-11-24 人类回复「确认」） |
| `term_pre_gate` | 通过：全部业务概念（`BDocx`、`LogicalState`、`DiskState`、`StyleOp`、`BDocxCapabilityManifest`、`PendingDiff`、`CapabilityGrant`）均已注册于 ADUS；新增 `DocQualityReport` / `DocQualityIssue` 属内部技术诊断结构，不引入未注册业务 `term_ref` |

---

## 11 项 Issue Trace（ADU §6）

1. **用户可见症状**：
   - Agent 与人类用户在完成长篇 `BDocx` 写作/修订后，缺乏自动化文档体检能力（无法在交付前自动发现空标题、标题跳级、过期目录、断链内部书签、缺图、空表格/空图表、残留占位符或未决受保护修订）。
   - Agent 的 `style_ops` 块属性目前仅开放 `textAlign`，无法调整行距（`lineHeight`）、段前/段后距（`spaceBefore`/`spaceAfter`）与缩进（`indentLeft`/`indentRight`/`indentFirstLine`），导致公文/论文等常见排版需求只能由人类手工逐段操作。

2. **入口点**：
   - 后端纯 Rust 质检引擎：`src-tauri/src/doc/native_docx/quality_check.rs`（新增）
   - Tauri 只读 IPC：`src-tauri/src/doc/routes.rs::route_check_quality` + `src-tauri/src/lib.rs`（`doc.check_quality`）+ `src/services/docService.ts::checkDocxQuality`
   - AG 只读工具：`src-tauri/src/ag/tool_registry.rs`（注册 `check_document`）、`src-tauri/src/ag/tool_exec.rs`（执行分发）、`src-tauri/src/ag/prompt_runtime.rs`（只读工具集投影）
   - `style_ops` 块级排版扩面：`src-tauri/resources/bdocx-agent-capabilities.json`（v1.6.0 → v1.7.0）、`src-tauri/src/ag/bdocx_capabilities.rs`、`src/services/edStyleOps.ts`

3. **相关规则**：
   - `BR-DOC-DATA-001` / `BR-DOC-DATA-002`（纯 Rust 本地只读质检，零外部进程）
   - `BR-SYS-DATA-006`（`BDocxCapabilityManifest` 单一运行时声明、工具 Schema 与校验器同源投影）
   - `BR-AG-DATA-001` / `BR-AG-STATE-002`（只读工具归属 `CapabilityGrant`，不绕过 `PendingDiff` 写入边界；原生 `.docx` 只读不获写权）
   - `BR-ED-DATA-001` / `BR-ED-DATA-007`（前端 `edStyleOps` 严格校验与安全应用段落排版属性）

4. **相关链路**：
   - `DOC-CONVERT`（只读质检引擎与 `doc.check_quality` 路由）
   - `AG-TOOL` / `AG-TURN`（只读工具 `check_document` 注册、授权与执行；`propose_edit(style_ops)` 段落排版扩展）
   - `ED-EDIT` / `DE-DIFF`（消费新增的 `style_ops` 段落排版属性并维持 `DiffCard` 审阅裁决）

5. **生产者块**：
   - `src-tauri/src/doc/native_docx/quality_check.rs`（`BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-212`）
   - `src-tauri/src/doc/routes.rs::route_check_quality`（`BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-213`）
   - `src-tauri/src/ag/bdocx_capabilities.rs`、`src/services/edStyleOps.ts`

6. **消费者块**：
   - `src-tauri/src/ag/tool_exec.rs`（执行 `check_document` 并返回结构化 JSON 给模型）
   - `src/services/docService.ts`（前端调用 `doc.check_quality`）
   - `src/services/deService.ts`（通过 `edStyleOps.ts` 应用/预览 `style_ops`）

7. **空规则块**：
   - 新增内部辅助函数均限定模块私有，公开/路由入口按 ADU §4 标注 `@GOV` 并映射至已注册规则（`BR-DOC-DATA-002` / `BR-SYS-DATA-006`）。

8. **boundary 假设**：
   - `doc.check_quality` 与 `check_document` 严格只读：不修改 `DiskState` 或 `LogicalState`，不触发保存或脏态。
   - 优先读取已打开会话的 `LogicalState`（`ed_session_snapshots`），未打开时读取 `DiskState`；原生 `.docx` 允许只读体检，但绝不开放写工具。
   - 新增的 `style_ops` 段落排版属性（`lineHeight`/`spaceBefore`/`spaceAfter`/`indentLeft`/`indentRight`/`indentFirstLine`）均采用严格数值范围校验（防负值/超大值破坏排版），且继续走标准 `PendingDiff`/`DiffCard` 裁决。

9. **运行时假设**：
   - 质检在本地纯 Rust 毫秒级完成，不发网络请求、不调用外部进程；单次返回诊断条目上限 200 条防上下文爆炸。

10. **不变量风险**：
    - `bdocx-agent-capabilities.json` 从 `1.6.0` 升至 `1.7.0` 时，必须同步更新 `bdocx_capabilities.rs` 与 `A-SYS-I-P-04` 的版本断言。
    - `tool_registry.rs` 对只读工具权限矩阵有严格单测，新增 `check_document` 时必须明确纳入 `ReadOnly` 工具类别并补齐授权单测，绝不赋予写权限。

11. **验证计划**：
    - **Rust 单测**：`quality_check.rs` 8 项规则逐项命中与零误报单测；`route_check_quality` 路由单测；`tool_registry.rs` / `tool_exec.rs` 对 `check_document` 授权、只读执行与结果格式单测；`bdocx_capabilities.rs` v1.7.0 段落排版属性合法/非法边界校验单测。
    - **前端单测**：`src/services/edOperations.test.ts` 对新增 `style_ops` 段落属性（`lineHeight`/`spaceBefore`/`spaceAfter`/`indent*`）的 ProseMirror 应用与还原验证；`src/services/docService.test.ts` 对 `checkDocxQuality` IPC 封装测试。
    - **硬门验证**：`npx tsc --noEmit`、`npm run test:plan`、`cargo test --manifest-path src-tauri/Cargo.toml doc:: ag::`、`npx vitest run src/services/edOperations.test.ts src/services/docService.test.ts`、`npm run governance:generate`、`npm run governance:audit`。

---

## Scope Lock（已确认）

```yaml
task_type: CODE_CHANGE
scope_id: DOCX-UPGRADE-W2A-QC-AND-CAPABILITIES-01
confirmation: YES
scope_reason: Wave 2a 聚焦 8 项纯 Rust 文档自动质检（doc.check_quality + AG check_document 只读工具）与 BDocxCapabilityManifest v1.7.0 段落排版 style_ops 扩面；EditQueue 多选区排队与长文流式起草留作独立切片 W2b。
allowed_files:
  - src-tauri/src/doc/native_docx.rs
  - src-tauri/src/doc/native_docx/quality_check.rs     # 新增：8 项写作级文档自动质检
  - src-tauri/src/doc/native_docx/tests.rs
  - src-tauri/src/doc/routes.rs                        # 新增 route_check_quality
  - src-tauri/src/lib.rs                               # 接线 doc.check_quality IPC 路由
  - src-tauri/resources/bdocx-agent-capabilities.json  # v1.7.0 扩展 style_ops 段落排版属性
  - src-tauri/src/ag/bdocx_capabilities.rs             # v1.7.0 校验与投影
  - src-tauri/src/ag/tool_registry.rs                  # 注册只读工具 check_document
  - src-tauri/src/ag/tool_exec.rs                      # 执行 check_document
  - src-tauri/src/ag/prompt_runtime.rs                 # 只读工具集合同步
  - src/services/docService.ts                         # 前端 checkDocxQuality 封装
  - src/services/docService.test.ts
  - src/services/edStyleOps.ts                         # 支持段落排版属性应用
  - src/services/edOperations.test.ts
  - docs/01_modules/SYS/docx/A-SYS-I-P-04_BDocx代理编辑能力协议.md
  - docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md                 # 仅由 governance:generate 自动刷新
  - .governance/issues/DOCX-UPGRADE-W2A-QC-AND-CAPABILITIES-01.md
  - .governance/active_scope.json                      # 仅在人类 confirmation=YES 后登记工作包
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src-tauri/src/workspace/save.rs
  - src-tauri/src/doc/pptx_session.rs
  - src/components/ed/Editor.tsx                       # W2a 不改大型编辑器组件（EditQueue 归 W2b）
```

---

## Task Runtime Report（Wave 2a · 2026-11-24）

- **task_type / governance_phase**：`CODE_CHANGE` / `VALIDATION`
- **实际交付**：
  1. **8 项纯 Rust 写作级自动质检**：新增 [`quality_check.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/quality_check.rs)（`empty_heading`、`heading_level_skip`、`toc_stale`、`broken_internal_ref`、`missing_image_resource`、`empty_chart_or_table`、`placeholder_left`、`unresolved_protected_revision`），单次上限 200 条诊断，严格只读零副作用。
  2. **人机双入口接线**：
     - Tauri IPC 只读命令 `doc.check_quality`（[`routes.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/routes.rs) + [`lib.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/lib.rs) + [`docService.ts`](file:///Users/imatstarbucks/binder/src/services/docService.ts)），优先消费前端传入 `LogicalState`，否则只读 `DiskState`。
     - AG 只读工具 `check_document`（[`tool_registry.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/ag/tool_registry.rs) + [`tool_exec.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/ag/tool_exec.rs) + [`prompt_runtime.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/ag/prompt_runtime.rs)），纳入 `ReadOnly` / `document_read` 授权矩阵，可返回结构化 `blockId` 供 Agent 发起后续 `propose_edit` 修复提案。
  3. **`BDocxCapabilityManifest` v1.7.0 段落排版 `style_ops` 扩面**：
     - [`bdocx-agent-capabilities.json`](file:///Users/imatstarbucks/binder/src-tauri/resources/bdocx-agent-capabilities.json)（v1.7.0）、[`bdocx_capabilities.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/ag/bdocx_capabilities.rs)、[`edStyleOps.ts`](file:///Users/imatstarbucks/binder/src/services/edStyleOps.ts) 与 [`A-SYS-I-P-04`](file:///Users/imatstarbucks/binder/docs/01_modules/SYS/docx/A-SYS-I-P-04_BDocx代理编辑能力协议.md) 四方同步新增 `lineHeight`、`marginTop`、`marginBottom`、`marginLeft`、`marginRight`、`textIndent` 六项受控段落排版属性，带严格数值/单位范围校验，继续经 `PendingDiff`/`DiffCard` 裁决。
- **自动化验证证据**：
  - `cargo test --manifest-path src-tauri/Cargo.toml doc::`：**93/93 passed**（含 8 项质检全覆盖单测 `w2a_quality_check_detects_all_8_rules_and_passes_clean_document`）
  - `cargo test --manifest-path src-tauri/Cargo.toml ag::bdocx_capabilities`：**9/9 passed**（v1.7.0 清单、Schema 投影与四方一致性通过）
  - `cargo test --manifest-path src-tauri/Cargo.toml ag::tool_registry`：**23/23 passed**（28 个注册工具权限矩阵与 `check_document` 校验通过）
  - `npx vitest run src/services/docService.test.ts src/services/edOperations.test.ts`：**65/65 passed**（含 `checkDocxQuality` 与 `parseStyleOps` 段落排版属性合法/越界单测）
  - `npx tsc --noEmit`：**passed（0 errors）**
  - `npm run test:plan`：**passed**；`npm run governance:generate`：**passed**（502 `@GOV` 块，1,452 测试用例）
  - `governance:audit`：Wave 2a 全部改动文件 **0 findings**，`test_governance: passed`，`product_capability: passed`；全仓退出码 1 仍仅因工作树既有未提交的 4 条 XLSX 规则。
- **未验证项（`unresolved_items`）**：
  - 真实桌面端窗口调用 `doc.check_quality` 与真实模型自主触发 `check_document` + 段落排版 `style_ops` 端到端回合尚未实机验证。
