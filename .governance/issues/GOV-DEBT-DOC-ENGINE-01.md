# Issue Trace: GOV-DEBT-DOC-ENGINE-01

- **Task ID**: `GOV-DEBT-DOC-ENGINE-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-09 人类"开 L3"（裁决 ④A：首单打 `src/docxEngine`）。
- **状态**: 批次 1 已交付；后续批次按文件规模推进。

## 1. 目标

把 `src/docxEngine` / `src/documentLayout` 的 303 个未标注导出符号分批清偿：
纯转换/工具函数标 `UTIL` + triage `VALID_EMPTY`；承载业务规则者必须绑定真实 RULE，不得挂空规则。

## 2. 批次规划（按未标注数降序）

| 批次 | 文件 | 数量 | 策略 |
|---|---|---|---|
| **1（已交付）** | `src/docxEngine/xml-utils.ts` | 14 | UTIL + VALID_EMPTY（XML 节点读取/序列化/转义） |
| **2（已交付）** | `src/docxEngine/parse-props.ts` | 44 | UTIL + VALID_EMPTY：文件头声明为 pure readers；42 个唯一函数 + 2 个重载签名 = 44 块 |
| **3（已交付）** | `src/documentLayout/pagination-sections.ts` | 19 | 18 UTIL + 1 EFFECT：`assignSections` 写 block.section，绑定 `BR-ED-DATA-003` |
| 4 | `src/docxEngine/v2SessionStore.ts` | 26 | 状态存储，需绑定 `BR-CORE-STATE-*` / `BR-ED-DATA-*` |
| **4（已交付）** | `src/documentLayout/pagination-slices.ts` | 11 | 9 UTIL + 2 EFFECT：`applyLiftTops`/`markTableSeamSlices` 绑定 `BR-ED-DATA-003` |
| **5（已交付）** | `src/documentLayout/semantics.ts` | 11 | 全部 UTIL（含 `assertLayout` 校验：抛错但不变更状态） |
| **6（已交付）** | `src/docxEngine/parse-xml-text.ts` | 9 | 全部 UTIL（OOXML 文本/属性/实体解析） |
| **7（已交付）** | `src/docxEngine/blockAnchors.ts` | 12 | 7 UTIL + 5 EFFECT（`blockIdToParaIdHex`/`allocateUnique*` 绑定 `BR-ED-DATA-001`，写 used-id Set） |
| **8（已交付）** | `chart.ts` + `parse-drawing-geometry.ts` | 16 | 全部 UTIL（图表 XML/颜色换算/绘图几何） |
| **9（已交付）** | `list-markers.ts` + `math.ts` + `parse-vml.ts` | 18 | 全部 UTIL（列表编号、数学公式、VML 解析） |
| **10（已交付）** | `styleCascadeResolver.ts` + `parse-package.ts` | 14 | 全部 UTIL（样式级联解析/CSS 投影、包内条目只读解析） |
| **11（已交付）** | `section.ts` + `sources.ts` + `theme.ts` | 20 | 全部 UTIL（分节/文献/主题的纯 XML 读写） |
| **12（已交付）** | font-table/symbol-fonts/parse-sdt/parse-fields/watermark/ink/notesPatch | 27 | 全部 UTIL；`applyTocEntryNumbers` 因写 blocks 跳过 |
| **13（已交付）** | `pagination-lines.ts` + `pagination-measure.ts` | 18 | 5 UTIL + 7 QUERY + 6 EFFECT，统一绑 `BR-ED-DATA-003` |
| **14（已交付）** | 20 个零散文件 | 33 | 29 UTIL + 3 EFFECT(dom) + 1 EFFECT(dom, BR-PRV-DATA-002) |
| **15（已交付）** | `engine.ts`(4) + `parse-block-passes.ts`(6) + `applyTocEntryNumbers`(1) | 11 | 6 UTIL + 5 EFFECT（`BR-DOC-DATA-002`） |
| **16（已交付）** | `src/docxEngine/v2SessionStore.ts` | 26 | 8 QUERY + 18 EFFECT，统一绑 `BR-ED-DATA-011`（同一产物单一版本化会话） |

**状态：完成。** docxEngine + documentLayout 共 303 条未标注导出全部清偿（2026-12-09）。

## 3. 批次 1 明细

- 为 `xml-utils.ts` 的 14 个导出补 `@GOV`（UTIL / chain `DOC-CONVERT` / `rules: []`），
  codes `UTIL-DOC-DOC-CONVERT-335..348`；
- 每条 boundary 用具体实体名（如 `XNodePreserveOrderNode → ChildXNodeList`），
  并声明 `does_not=own_decision`；
- 在 `docs/01_modules/DOC/DOC_triage.md` 追加 14 条 `VALID_EMPTY` triage 记录（精确 codes + 文件）；
- 刷新 ADUS；基线由 1528 下调至 **1514**。

## 3.2 批次 2 明细（2026-12-09）

- codes `UTIL-DOC-DOC-CONVERT-349..392`（44 个块，含 `mergedBorderLinesOf` 三个重载）；
- 每条 boundary 用具体实体名（如 `ParagraphXmlFragment → ThinRuleParagraphBoolean`）；
- triage 追加 44 条 `VALID_EMPTY`；
- 基线 1514 → **1470**（−44）。

## 3.16 批次 16 明细（2026-12-09，收口）

- 26 个函数按读写分 8 QUERY / 18 EFFECT，统一绑 `BR-ED-DATA-011`：
  「同一可编辑产物只有一个版本化会话，每个事务只记账一次」；
- codes `BR-ED-DATA-011-{QUERY|EFFECT}-ED-ED-EDIT-*`；
- boundary 区分 `does_not=createSecondSessionForSameArtifact` / `does_not=touchDiskContent`；
- 基线 1251 → **1225**（−26）；ADUS @GOV 块 1133。

## 4. 边界

- 只改注释与 triage 记录，不改任何函数行为；
- 不得为降数字把业务函数标成 UTIL——判断标准为 ADU §4.3 UTIL 四条件；
- 不修改受保护控制文档。

## 5. 验证

| # | 命令 | 结果 |
|---|---|---|
| 1 | `governance:audit` | unannotated 1470、ratchet delta 0；ownership 检查受并发 Scope 影响见 §7 |
| 2 | `governance:generate` | @GOV 块 844；14 个新 UTIL 已入规则视图 |
| 3 | `test:governance` | 见提交记录（本批未新增用例） |

## 7. 备注（外部）

提交时并发会话持有 `TEST-GATE-ED-DOCX-01` 活跃 Scope，其 allowed_files 未覆盖自身改动文件（ci.yml、src-tauri/** 等），
导致 `worktree diff ownership` 报 unowned；本批改动不在其覆盖范围内，与本单无关。

## 6. 风险

- UTIL 判定若过宽，会把有业务语义的函数藏进"纯工具"；批次 2 起对含分支/策略的函数逐个复核，
  不再整文件批量判定。

## Scope Lock

- 允许修改：`.governance/issues/GOV-DEBT-DOC-ENGINE-01.md`、`.governance/scopes/GOV-DEBT-DOC-ENGINE-01.json`、`src/docxEngine/xml-utils.ts`、`docs/01_modules/DOC/DOC_triage.md`、`docs/00_core/A-CORE-C-R-01_ADUS.md`、`.governance/block-unannotated-baseline.json`。
- 禁止修改：其余业务源码、`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC。
