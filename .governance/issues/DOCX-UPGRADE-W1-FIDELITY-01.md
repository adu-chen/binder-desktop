---
文档编号：CORE-ISSUE-DOCX-UPGRADE-W1-FIDELITY-01
文档状态：A
负责模块：DOC
文档职责：Binder DOCX 升级路线 Wave 1（纯 Rust native_docx 往返保真闭环、段内无损补丁、OOXML 校验器与四方能力升档）的 Issue Trace 与 Scope Lock
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-DOC-M-T-01_文档转换技术设计.md、A-SYS-I-P-04_BDocx代理编辑能力协议.md
直接承接：DOCX 升级 Wave 1（W1a–W1d）实现与实证升档
使用边界：定义 Wave 1 问题溯源、11 项 Issue Trace、Scope Lock 与验证计划；confirmation 为 PENDING 时不得修改任何业务代码文件
---

# Issue Trace & Scope Lock — DOCX-UPGRADE-W1-FIDELITY-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `DOCX-UPGRADE-W1-FIDELITY-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `VALIDATION` |
| `status` | `VALIDATION`（Wave 1 自动化与本范围治理零违规；全仓 `governance:audit` 仅余工作树既有未提交 XLSX 规则 `OWNER_MISSING`） |
| `scope_mode` | `explicit` |
| `confirmation` | `YES`（2026-11-24 人类回复「确认」） |
| `term_pre_gate` | 通过：涉及业务概念（`BDocx`、`EditDraft`、`StyleSubset`、`TableCellShading`、`BDocxCapabilityManifest`、`DiskState`、`LogicalState`）均已注册于 ADUS；新增 `OoxmlValidator`/`RawRPr`/`TextPatch`/`ResolvedStyleChain` 属内部技术实现符号，不引入未注册业务 `term_ref` |

---

## 11 项 Issue Trace（ADU §6）

1. **用户可见症状**：
   - `BDocx` 编辑普通段落并保存后，段内 TipTap 未建模的 OOXML run 属性（字间距、缩放、文字效果、局部书签/域）被整段重建清除。
   - `style_subset.rs` 与 `bdocx-agent-capabilities.json`（v1.6.0）中仍有 19 项已实现或部分实现特性停留在 `required_pending`（仅 5 项为 `verified`），缺乏自动化 OOXML 结构校验器与真实 Word/WPS 黄金语料往返闭环。
   - 复杂样式继承（`docDefaults → tableStyle → pStyle → numPr → cStyle → direct` + toggle XOR + `w:compat`）未完全对齐 ECMA-376，导致 PRV 预览与 ED 编辑草稿视觉存在偏差。
   - 含大图 DOCX 保存时仍对未改媒体执行解压/重压；打开加密 DOCX（OLE2 容器）时仅报通用「无效 ZIP / 转换失败」，未给出明确加密提示；`xml.rs` 手写扫描器对 CDATA/注释/PI 边界防护不足；`block_apply.rs` 与 `patch.rs` 存在两条写回编排路径。

2. **入口点**：
   - 打开与解析：`src-tauri/src/doc/routes.rs::route_open_for_edit` → `src-tauri/src/doc/native_docx/read.rs` → `styles.rs` / `read_paragraphs.rs` / `read_runs.rs`
   - 保存与写回：`src-tauri/src/doc/routes.rs::{route_save_from_edit, route_apply_block_changes}` → `src-tauri/src/doc/native_docx/{patch.rs, block_apply.rs, write_blocks.rs, sections.rs, package.rs, archive.rs}`
   - 能力分级：`src-tauri/src/doc/style_subset.rs::classify_style`、`src-tauri/resources/bdocx-agent-capabilities.json`
   - 原生预览加密识别：`src/components/prv/docxEngineBridge.ts::loadDocxForPreview`

3. **相关规则**：
   - `BR-DOC-DATA-001`（双轨分离、纯 Rust 本地无外部进程、异常明确报错）
   - `BR-DOC-DATA-002`（`StyleSubset` 五档契约与双向往返保真、四方对齐）
   - `BR-DOC-DATA-003`（`blockId` 会话级重建与 `data-docx-index` 锚定）
   - `BR-DOC-STATE-001`（`SM-DOC-01` 打开/保存失败不破坏原文件）
   - `BR-PRV-DATA-001`（原生 `.docx` 预览只读与错误分类）
   - `BR-SYS-DATA-006`（`BDocxCapabilityManifest` 单一运行时声明与四方一致）
   - `X-SEQ-004`、`X-FORBID-004`

4. **相关链路**：
   - `DOC-CONVERT`（主链：打开解析、样式级联、段内修补、归档写回、OOXML 校验）
   - `PRV-VIEW`（只读预览加密魔数识别）
   - `ED-EDIT` / `AG-TOOL` / `DE-DIFF`（消费四方对齐后的 `BDocxCapabilityManifest` 往返等级，本次不改前端编辑协议）

5. **生产者块**：
   - `src-tauri/src/doc/native_docx.rs` / `native_docx/*.rs`（`BR-DOC-DATA-002-*`）
   - `src-tauri/src/doc/style_subset.rs`（`BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-001`）
   - `src/components/prv/docxEngineBridge.ts`（`BR-PRV-DATA-001-*`）

6. **消费者块**：
   - `src-tauri/src/doc/routes.rs`、`src-tauri/src/doc/edit_chain.rs`
   - `src-tauri/src/ag/bdocx_capabilities.rs`（启动时加载并校验 `bdocx-agent-capabilities.json` 与 `classify_style` 一致性）
   - `src/components/prv/DocxPreview.tsx`、`src/components/ed/Editor.tsx`

7. **空规则块**：
   - 新增内部辅助模块 `text_patch.rs` 与 `ooxml_validator.rs` 均限定 `pub(super)`，归属 `DOC-CONVERT` / `BR-DOC-DATA-002`，不产生孤立游离公开入口；需要 `@GOV` 标注的新导出/边界点在实现期按 ADU §4 同步登记。

8. **boundary 假设**：
   - 双轨身份判定（`is_bdocx` / `EditDraft`）与 WS 原子落盘不变。
   - 未修改顶层块继续 100% 字节级复用原 XML；已修改段落仅在拓扑兼容时走段内定点文本修补，否则回落至 `rawRPr` 合并重建，绝不静默丢弃受保护块。
   - **范围防爆隔离**：`workspace::save::content_hash`（FNV-1a → SHA-256）因牵涉全格式 `ed_session_snapshots` 历史基线兼容性，不纳入本波次 `allowed_files`，留作独立迁移切片处理。

9. **运行时假设**：
   - 保持零 LibreOffice / 零 Pandoc / 零网络请求；所有测试与校验在本地进程内执行。
   - `ooxml_validator` 运行于测试套件与可控校验路径，不阻塞正常只读预览；发现非法 OOXML 输出直接失败关闭。

10. **不变量风险**：
    - `text_patch.rs` 若误判多 run 合并边界，可能导致文本替换错位或 XML 破坏 → 必须要求：仅当 `<w:t>` 文本拓扑 1:1 可精确对齐且替换后通过 `ooxml_validator` 才启用，否则安全回退到 `rawRPr` 合并写回。
    - `archive.rs` 使用 `raw_copy_file` 直拼未改条目时，必须确保目录条目与已修改部件不重复写入，并保持 ZIP 条目名唯一。
    - `bdocx_capabilities.rs` 存在四方一致性单元测试，升档 `style_subset.rs` 时必须同步更新 `bdocx-agent-capabilities.json`、`A-SYS-I-P-04` 与 `A-DOC-M-T-01`。

11. **验证计划**：
    - **W1a（OOXML 校验器 + 加固）**：新增 `ooxml_validator.rs`（校验 ZIP 完整性、`[Content_Types].xml`、`.rels` 闭环无悬空 `rId`、XML 良构性、关键 `xsd:sequence` 顺序、媒体存在性）；加固 `xml.rs`（CDATA/注释/PI）；`archive.rs` 零解压直拼 + OLE2 加密魔数识别（含 PRV `docxEngineBridge.ts` 友好错误码）。
    - **W1b（样式级联 + 段内无损补丁）**：`styles.rs` 补齐 ECMA-376 级联与 toggle XOR / `w:compat`；新增 `text_patch.rs` 实现纯文本定点修补，保留原书签/域/`rPr`；`read_runs.rs`/`write_blocks.rs` 支持未建模 `rawRPr` 透传合并；`sections.rs`/`package.rs` 强化 `xsd:sequence` 保序。
    - **W1c（写回主链收口）**：`block_apply.rs` 与 `patch.rs` 共享统一修补执行逻辑，消除双路径漂移。
    - **W1d（语料实证与四方升档）**：针对 `docx-native-verify/` 真实语料与新增边界构造样本执行「打开 → 编辑 → 保存 → `ooxml_validator` 0 报错 → 重开校验」全覆盖测试；将实测闭环的特性在 `style_subset.rs`、`bdocx-agent-capabilities.json`、`A-SYS-I-P-04`、`A-DOC-M-T-01` 四方同步升档为 `verified`。
    - **硬门验证**：对实际 `changed_files` 运行 `npm run test:plan`、`npm run test:related`、`npm run governance:generate`、`npm run governance:audit`、`npm run product:audit` 与 `cargo test`。

---

## Scope Lock（已确认）

```yaml
task_type: CODE_CHANGE
scope_id: DOCX-UPGRADE-W1-FIDELITY-01
confirmation: YES
scope_reason: Wave 1 聚焦纯 Rust native_docx 往返保真闭环（OOXML 校验器、段内无损补丁、完整样式级联、零解压直拼、OLE2 加密识别与四方能力实证升档），不触碰 WS 基线哈希迁移、ED 交互重写或活跃 PPTX/XLSX 工作树。
allowed_files:
  - src-tauri/src/doc/native_docx.rs
  - src-tauri/src/doc/native_docx/archive.rs
  - src-tauri/src/doc/native_docx/block_apply.rs
  - src-tauri/src/doc/native_docx/blocks.rs
  - src-tauri/src/doc/native_docx/ooxml_validator.rs   # 新增：OOXML 结构与关系校验器
  - src-tauri/src/doc/native_docx/package.rs
  - src-tauri/src/doc/native_docx/patch.rs
  - src-tauri/src/doc/native_docx/read_paragraphs.rs
  - src-tauri/src/doc/native_docx/read_runs.rs
  - src-tauri/src/doc/native_docx/sections.rs
  - src-tauri/src/doc/native_docx/styles.rs
  - src-tauri/src/doc/native_docx/text_patch.rs        # 新增：段内最小损伤文本补丁
  - src-tauri/src/doc/native_docx/write_blocks.rs
  - src-tauri/src/doc/native_docx/xml.rs
  - src-tauri/src/doc/native_docx/tests.rs
  - src-tauri/src/doc/style_subset.rs
  - src-tauri/resources/bdocx-agent-capabilities.json
  - src/components/prv/docxEngineBridge.ts
  - src/components/prv/PrvToolbar.test.tsx
  - docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md
  - docs/01_modules/SYS/docx/A-SYS-I-P-04_BDocx代理编辑能力协议.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md                 # 仅由 governance:generate 自动刷新
  - .governance/issues/DOCX-UPGRADE-W1-FIDELITY-01.md
  - .governance/active_scope.json                      # 仅在人类 confirmation=YES 后登记工作包
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src-tauri/src/workspace/save.rs                    # SHA-256 基线升级涉及全格式快照迁移，另行独立切片
  - src-tauri/src/doc/pptx_session.rs                  # 保护工作树既有 PPTX 改动
  - src/components/ed/**                               # Wave 1 不改前端编辑器交互（归 Wave 3/4）
```

---

## Task Runtime Report（Wave 1 · 2026-11-24）

- **task_type / governance_phase**：`CODE_CHANGE` / `VALIDATION`
- **实际交付（W1a–W1d）**：
  - **W1a**：新增 [`ooxml_validator.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/ooxml_validator.rs)（ZIP / `[Content_Types].xml` / `.rels` 闭环 / `quick_xml` 良构 / 悬空 `rId` / `CT_Settings` & `CT_SectPr` `xsd:sequence` 顺序校验）；加固 [`xml.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/xml.rs) 正确跳过含 `>` 的 CDATA 与 PI；[`archive.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/archive.rs) 启用 `ZipWriter::raw_copy_file` 零解压直拼未改条目并新增 OLE2 加密魔数识别（`DOCX_ENCRYPTED_OR_LEGACY_OLE2`）；同步 [`docxEngineBridge.ts`](file:///Users/imatstarbucks/binder/src/components/prv/docxEngineBridge.ts) 返回 `PRV_DOCX_ENCRYPTED_OR_LEGACY`。
  - **W1b**：新增 [`text_patch.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/text_patch.rs) 实现纯文本修改段内定点替换（保留原 `<w:p>` 属性、`<w:pPr>`、书签、`<w:rPr>` 未建模子元素）；[`styles.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/styles.rs) 补齐 ECMA-376 §17.7.3 Toggle 属性（`w:b`/`w:i`/`w:strike`）XOR 继承；修复 [`sections.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/sections.rs) `<w:displayBackgroundShape/>` 插入位置以符合 `CT_Settings` `xsd:sequence`。
  - **W1c**：[`patch.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/patch.rs) 与 [`block_apply.rs`](file:///Users/imatstarbucks/binder/src-tauri/src/doc/native_docx/block_apply.rs) 均接入统一 `try_patch_paragraph_text_in_place` 与 `write_package_splicing_base`，保持双路径阴影测试 100% 一致。
  - **W1d**：新增 6 组 Wave 1 专项测试（覆盖 `docx-native-verify/` 全部真实 `.docx` 语料零改动字节一致 + `ooxml_validator` 0 报错 + 19 项全特性往返），将 19 项实测闭环特性在 `style_subset.rs`、`bdocx-agent-capabilities.json`、`A-DOC-M-T-01`、`A-SYS-I-P-04` 四方同步升档为 `verified`。
- **自动化验证证据**：
  - `cargo test --manifest-path src-tauri/Cargo.toml doc::`：**92/92 passed**（含 `native_docx` 56/56）
  - `cargo test --manifest-path src-tauri/Cargo.toml ag::bdocx_capabilities`：**9/9 passed**（四方清单与 `classify_style` 一致性通过）
  - `npx vitest run src/components/prv/ src/services/docService.test.ts`：**43/43 passed**（含 OLE2 加密 DOCX 识别）
  - `npx tsc --noEmit`：**passed（0 errors）**
  - `npm run test:plan -- --files <14 Wave 1 files>`：**passed**（映射 `DOC, ED, PRV`，受影响 `AG, DE, DOC, ED, PRV, SYS`）
  - `npm run governance:generate`：**passed**（501 `@GOV` 块，1,450 动态发现测试）
  - `npm run governance:audit`：Wave 1 改动文件 **0 findings**，`test_governance: passed`，`product_capability: passed`；全仓退出码 1 仅因工作树既有未提交 XLSX 规则（`BR-DE-DATA-004`、`BR-DOC-DATA-004`、`BR-ED-DATA-011`、`BR-WS-DATA-004`）尚无生产 `@GOV` 承接。
- **未验证与待决项（`unresolved_items`）**：
  - 未在真实 Microsoft Word / WPS 桌面端人工重开校验视觉渲染。
  - 未运行全仓 `npm test` + 完整 `cargo test`（因工作树存在并行未提交 PPTX/XLSX 变更，已在 `test:plan` 中如实记录）。
  - `workspace::save::content_hash`（FNV-1a → SHA-256）涉及全格式 SQLite 快照基线迁移，按 Scope Lock 保留为独立切片。
