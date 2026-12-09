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
| 2 | `src/docxEngine/parse-props.ts` | 44 | 逐函数判定：纯解析 → UTIL；含业务策略 → 绑定 RULE |
| 3 | `src/docxEngine/v2SessionStore.ts` | 26 | 状态存储，需绑定 `BR-CORE-STATE-*` / `BR-ED-DATA-*` |
| 4 | `src/documentLayout/pagination-sections.ts` | 19 | 布局计算，纯函数为主 |
| 5 | 其余 45 个文件 | 200 | 按文件规模推进 |

## 3. 批次 1 明细

- 为 `xml-utils.ts` 的 14 个导出补 `@GOV`（UTIL / chain `DOC-CONVERT` / `rules: []`），
  codes `UTIL-DOC-DOC-CONVERT-335..348`；
- 每条 boundary 用具体实体名（如 `XNodePreserveOrderNode → ChildXNodeList`），
  并声明 `does_not=own_decision`；
- 在 `docs/01_modules/DOC/DOC_triage.md` 追加 14 条 `VALID_EMPTY` triage 记录（精确 codes + 文件）；
- 刷新 ADUS；基线由 1528 下调至 **1514**。

## 4. 边界

- 只改注释与 triage 记录，不改任何函数行为；
- 不得为降数字把业务函数标成 UTIL——判断标准为 ADU §4.3 UTIL 四条件；
- 不修改受保护控制文档。

## 5. 验证

| # | 命令 | 结果 |
|---|---|---|
| 1 | `governance:audit` | exit 0、0 findings、unannotated 1514、ratchet delta 0 |
| 2 | `governance:generate` | @GOV 块 844；14 个新 UTIL 已入规则视图 |
| 3 | `test:governance` | 见提交记录（本批未新增用例） |

## 6. 风险

- UTIL 判定若过宽，会把有业务语义的函数藏进"纯工具"；批次 2 起对含分支/策略的函数逐个复核，
  不再整文件批量判定。

## Scope Lock

- 允许修改：`.governance/issues/GOV-DEBT-DOC-ENGINE-01.md`、`.governance/scopes/GOV-DEBT-DOC-ENGINE-01.json`、`src/docxEngine/xml-utils.ts`、`docs/01_modules/DOC/DOC_triage.md`、`docs/00_core/A-CORE-C-R-01_ADUS.md`、`.governance/block-unannotated-baseline.json`。
- 禁止修改：其余业务源码、`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC。
