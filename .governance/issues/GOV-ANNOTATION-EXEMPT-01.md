# Issue Trace: GOV-ANNOTATION-EXEMPT-01

- **Task ID**: `GOV-ANNOTATION-EXEMPT-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `VALIDATION`
- **Decision Basis**: 2026-12-09 人类选定 **L1 方案 B**（声明式豁免表）并指令「落地」；豁免口径按方案 §4 六条、批准与复核机制按 §5。
- **Upstream**: `HEAD = 44f317ab`（L2 加固完成）；L1 方案见 2026-12-09 治理说明。

## 1. 目标

把 ADU §4.3「纯展示型 UI 组件不要求 @GOV」落成**可审计的声明**，与 §5.3.1「标注延期」严格区分：

- **豁免（本单）**＝本就不要求标注；
- **延期**＝该标但暂缓，有承接计划与退出条件。

两者不得混用；豁免同样是精确键（`file + symbol`），禁止通配与文本匹配。

## 2. 机制

### 2.1 豁免表

`.governance/annotation-exemptions.json`：

```json
{ "schema": 1, "note": "...", "entries": [
  { "file": "...", "symbol": "...", "reason": "...", "basis": "ADU §4.3",
    "evidence": "...", "owner": "ED", "approved_by": "...", "review_by": "YYYY-MM-DD" } ] }
```

### 2.2 引擎校验（fail-closed）

`validateAnnotationExemptions` 校验外层结构、必填字段（file/symbol/reason/owner）、
`review_by` 日期格式、精确键不重复。表损坏 → `ANNOTATION_EXEMPTIONS_INVALID` 判红。

### 2.3 陈旧检测（判红）

每条豁免在 audit 中逐条核对，命中任一条即 `ANNOTATION_EXEMPTION_STALE` 并判红：

- 源文件不存在；
- `review_by` 已过期（90 天复核制）；
- 目标不是可审计的导出符号（改名/删除）；
- 符号已补 `@GOV`（豁免必须删除，不能与标注共存）。

命中即红的设计目的：**豁免会自动腐烂**，不给「登记一次管三年」的机会。

### 2.4 生效方式

有效的豁免键在负空间扫描结果中被剔除，`BLOCK_UNANNOTATED scan` 新增 `exempted` 计数；
其余口径（基线棘轮、TERM、triage）不变。

## 3. 本次登记范围

从 128 个大写 `.tsx` 未标注组件中，按机械判据筛选：

- 文件内无 `services/` / `store/` 导入；
- 无 `callCommand(` / `invoke(` / `ipcClient` / `binderEvents`；
- 无 `@GOV`、无 `term_ref`。

**通过 45 条**（ED 29 / SYS 12 / AG 2 / PRV 2），落表并逐条写明 reason 与 evidence。

**落选 83 条**（仍计入存量债，不在本单豁免）：

| 原因 | 数量 |
|---|---|
| 引用 service/store（业务组件） | 77 |
| 文件已含 @GOV（部分标注，非纯展示） | 19 |
| 含 `term_ref` | 7 |
| 含 IPC/事件总线 | 5 |

（同一组件可命中多项，故合计大于 83。）

## 4. 批准与复核

- `approved_by`：`GOV-auto（人类 2026-12-09 批准方案 B，机械判定）`——机械判定，非人工逐条复核；
- `review_by`：`2027-03-09`（90 天）；
- 抽查建议：优先抽查 SYS/shell 与 AG 的条目（它们可能含交互回调）。

## 5. 效果

| 指标 | 前 | 后 |
|---|---|---|
| `BLOCK_UNANNOTATED` | 1573 | **1528** |
| 豁免 | 0 | 45 |
| 基线总量 | 1573 | **1528**（棘轮下调） |
| `governance:audit` | 红（AG +1） | **绿（exit 0、0 findings）** |

## 6. 边界

- 不改业务源码、规则定义、受保护控制文档；
- 不放宽扫描规则：豁免只对精确键生效，且四条陈旧条件任一命中即红；
- 不把「业务组件」写进豁免表——83 条落选者进入 L3 队列。

## 7. 验证

| # | 命令 | 结果 |
|---|---|---|
| 1 | `vitest -t "Annotation Exemptions"` | 3/3 |
| 2 | `governance:audit` | exit 0、0 findings、exempted 45、ratchet delta 0 |
| 3 | `governance:baseline --check` | 基线 1528 与实测一致（exit 0） |
| 4 | `test:governance` | 43/44；1 项失败为并发会话新增 AG 用例导致的断言 256 vs 257（非本单引入，见 Issue 备注） |

## 8. 已知外部红

工作树存在并发会话未提交的 AG 前端用例，使 `test_governance.test.mjs` 中 AG 用例基线断言
（256）与实测（257）不符。该断言应由所属工作包在自己的提交中更新，本单不代为吸收。

## Scope Lock

- 允许修改：`.governance/issues/GOV-ANNOTATION-EXEMPT-01.md`、`.governance/scopes/GOV-ANNOTATION-EXEMPT-01.json`、`.governance/annotation-exemptions.json`、`.governance/block-unannotated-baseline.json`、`scripts/governance_warning_policy.mjs`、`scripts/audit_taskflow_governance.mjs`、`scripts/test_governance.test.mjs`。
- 禁止修改：业务源码与测试、`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC。
