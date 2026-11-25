# Issue Trace: DOCX2-P1-UNIFIED-ENGINE-01

- **Task ID**: `DOCX2-P1-UNIFIED-ENGINE-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 1（建立统一 `src/docxEngine/` 公共 OOXML 内核并解除 PRV 私有绑定）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

按照已批准的 **Binder DOCX 2.0（路线 B）** 蓝图，完成 Phase 1 基础设施落位，为 Phase 2（OOXML-Native TipTap Schema 与零 HTML 装载）和 Phase 3（OOXML 原位外科 Patch 写回）铺平唯一真源：

1. **建立公共 `src/docxEngine/` 统一内核入口**：
   - 将原先锁在只读预览目录 `src/components/prv/docx-parser/` 下的 OOXML 解析内核提升为顶层公共引擎模块 `src/docxEngine/`（对外通过 `src/docxEngine/index.ts` 统一暴露 `parseDocx`、`DocxDocument`/`Block`/`SectionInfo`、样式/编号/表格/脚注/公式/分节能力）。
   - 新增 `src/docxEngine/README.md` 声明纯数据引擎边界（不依赖 React、不依赖 Tauri IPC、可在 Web Worker 与主线程无缝运行）。
   - 在 `src/docxEngine/index.ts` 增加 `@GOV` 标注（`BR-PRV-DATA-001`、`BR-PRV-DATA-002`、`BR-ED-DATA-003`）。
   - 新增 **Phase 1 读端增强桥接**：导出 `summarizeDocxModel(doc)`（供 Phase 0/Phase 2 语料回归与 `ED` 装载前置能力探测使用），并确保 `parseDocx` 在 19 份 `docx-native-verify/*.docx` 语料上 0 错误解析。
2. **PRV 与 `documentLayout` 无缝切换到 `src/docxEngine/`**：
   - 更新 `src/components/prv/DocxPreview.tsx`、`docxEngineBridge.ts`、`docxParseWorker.ts`、`docxParseOffThread.ts` 及 `src/documentLayout/`（`embeddedFonts.ts`、`pagination-sections.ts`、`pagination-types.ts`、`previewAdapter.ts`、`pageObjects.ts`）的 import 路径指向 `src/docxEngine/`。
   - 在 `src/components/prv/docx-parser/index.ts` 保留轻量重导出兼容层，防止外部或历史测试路径断裂。
3. **测试治理与开源合规同步**：
   - 在 `.governance/test-governance.json` 将 `src/docxEngine/**` 登记入 `ED` 模块 `source_globs`（`downstream` 已含 `PRV`），确保 `test:plan` / `test:governance` 严格映射、不触发 `UNMAPPED_CHANGED_FILE`。
   - 更新 `src/components/prv/GENOFFICE-NOTICE` 注明 `src/docxEngine/` 的 Apache-2.0 来源归属。
   - 在现有 `src/components/prv/PrvToolbar.test.tsx` 中新增 `src/docxEngine/` 统一入口与语料模型摘要单测（不新增测试文件，守住测试文件预算）。

**不在本次范围内（留待 Phase 2 / Phase 3）**：
- 不在 Phase 1 改动 `Editor.tsx` 的装载通道或 TipTap Schema（Phase 2 单独推进并带 `BDOCX_V2_ENGINE` 灰度开关）。
- 不修改 Rust 写盘逻辑（Phase 3 单独推进）。
- 不修改 `ADU.md` / `ADP.md` / `AGENTS.md` / `APC`。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）、`PRV`（`PRV-VIEW`）
- **关联规则**：`BR-PRV-DATA-001`、`BR-PRV-DATA-002`、`BR-ED-DATA-003`

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/docxEngine/**` | 新增 | 统一公共 OOXML 文档引擎（从 `src/components/prv/docx-parser/` 提升并统一入口 `index.ts` + `README.md` + `summarizeDocxModel`） |
| `src/components/prv/docx-parser/index.ts` | 修改 | 收敛为 `src/docxEngine/index.ts` 兼容重导出 |
| `src/components/prv/DocxPreview.tsx` | 修改 | import 切换至 `../../docxEngine` |
| `src/components/prv/docxEngineBridge.ts` | 修改 | import 切换至 `../../docxEngine` |
| `src/components/prv/docxParseWorker.ts` | 修改 | import 切换至 `../../docxEngine` |
| `src/components/prv/docxParseOffThread.ts` | 修改 | import 切换至 `../../docxEngine` |
| `src/components/prv/GENOFFICE-NOTICE` | 修改 | 补充 `src/docxEngine/` Apache-2.0 归属声明 |
| `src/documentLayout/embeddedFonts.ts` | 修改 | import 切换至 `../docxEngine` |
| `src/documentLayout/pagination-sections.ts` | 修改 | import 切换至 `../docxEngine` |
| `src/documentLayout/pagination-types.ts` | 修改 | import 切换至 `../docxEngine` |
| `src/documentLayout/previewAdapter.ts` | 修改 | import 切换至 `../docxEngine` |
| `src/documentLayout/pageObjects.ts` | 修改 | import 切换至 `../docxEngine` |
| `src/components/prv/PrvToolbar.test.tsx` | 修改 | 新增 `src/docxEngine` 统一入口与模型摘要测试 |
| `src/services/edRuntime.test.ts` | 修改 | import 切换至 `../docxEngine` |
| `.governance/test-governance.json` | 修改 | 在 `ED.source_globs` 登记 `src/docxEngine/**` |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P1-UNIFIED-ENGINE-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p1_unified_engine` 状态 |

---

## 4. 测试与验证计划

1. `npx vitest run src/components/prv/PrvToolbar.test.tsx src/components/ed/extensions/PaginationSuite.test.ts src/services/edRuntime.test.ts`
2. `npx tsc --noEmit`（验证 Phase 1 全部文件 0 类型错误）
3. `npm run test:plan -- --files src/docxEngine/index.ts src/components/prv/docxEngineBridge.ts src/documentLayout/previewAdapter.ts`
4. `npm run governance:generate` + `npm run governance:audit`（验证 Phase 1 文件 0 findings）

---

## 5. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 6. Task Runtime Report

- **actual_changed_files**:
  - `src/docxEngine/**`（从 `src/components/prv/docx-parser/` 提升为顶层统一 OOXML 引擎 + `index.ts` `@GOV` `ED-ED-EDIT-102` + `summarizeDocxModel` + `README.md`）
  - `src/components/prv/docx-parser/index.ts`（收敛为对 `src/docxEngine/index` 的兼容重导出，清理冗余旧副本）
  - `src/components/prv/{DocxPreview.tsx,docxEngineBridge.ts,docxParseWorker.ts,docxParseOffThread.ts,GENOFFICE-NOTICE,PrvToolbar.test.tsx}`
  - `src/documentLayout/{embeddedFonts.ts,pagination-sections.ts,pagination-types.ts,previewAdapter.ts,pageObjects.ts}`
  - `src/services/edRuntime.test.ts`
  - `.governance/test-governance.json`（在 `ED.source_globs` 登记 `src/docxEngine/**`）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`、`.governance/active_scope.json`
- **automated_tests**:
  - `npx vitest run src/components/prv/PrvToolbar.test.tsx src/components/ed/extensions/PaginationSuite.test.ts src/services/edRuntime.test.ts`：**3 files / 154 passed (0 failed)**
  - `npx tsc --noEmit`：Phase 1 全部文件 **0 类型错误**
  - `npm run test:plan -- --files src/docxEngine/index.ts src/components/prv/docxEngineBridge.ts src/documentLayout/previewAdapter.ts`：`status: passed`（`direct modules: ED, PRV`）
  - `npm run governance:generate` + `governance:audit`：ADUS 刷新通过（`@GOV` 块 515），`src/docxEngine/**` **`checks=0`、`governance_findings=0`、`term_findings=0`**
- **manual_system_validation**:
  - **未验证**：桌面端 WKWebView 实机打开预览验证（属纯模块提升与路径收敛，无渲染算法变更）。

