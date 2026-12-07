---
文档编号：CORE-X-R-03
文档状态：A
负责模块：CORE
文档职责：规则层治理债务台账——登记"规则声明 / 引擎实现 / 项目实践"三方漂移形成的可偿还债务、偿还触发条件与承接项
上游约束：ADU.md（§3.3 / §4.6 / §5.6 / §5.7 / §6）、ADP.md（§1.2 / §3.1 / §4）、AGENTS.md（§4 / §9）
直接承接：ADU/ADP 中标注 `enforcement: pending` 的条目；各模块 @GOV 补标注工作项；治理脚本（audit / generate / scope）改造
使用边界：本文只登记债务与偿还口径，不定义 RULE / CHAIN / MODULE / TERM / CONSTRAINT，不被代码追溯；不替代 triage 报告与标注延期清单；不改变任何 Stop Condition
变更要求：新增或关闭债务必须更新 §2 清单与 §4 变更记录；关闭项保留行并标记 CLOSED 与证据，不得删除
---

# 规则层治理债务台账

## §1 目的与口径

2026-12-07 规则层自检（GOV-RULES-ALIGN-01）确认：规则层文档本身结构成熟，但存在
**「规则声明 > 引擎实现 > 项目实践」三层漂移**。其中一部分已在本轮修订中直接清偿，
其余不能一次性偿还的部分集中登记于此，**按业务进度逐步偿还**，不设独立还债窗口。

口径：

- 债务编号 `DEBT-GOV-NNN`，全局唯一、不复用；关闭后保留行。
- 只有满足以下之一才登记：① 规则已声明但引擎未实现；② 引擎已实现但规则未声明；
  ③ 双方一致但存量数据无法即时达标；④ 文档卫生类系统性缺陷。
- 债务 **不是豁免**：登记债务不等于允许违反对应规则；违反仍按 ADU/ADP 判定。
  债务只说明"当前无法全量达标"，并给出可验证的偿还路径。
- 每项债务必须有**可判定的关闭证据**（具体命令输出、文件行号或登记表条目）。

## §2 债务清单

| 编号 | 类别 | 债务摘要 | 偿还触发 | 状态 |
|------|------|----------|----------|------|
| DEBT-GOV-001 | 存量 | 1357 个导出符号无 `@GOV`（负空间存量），且 audit 恒 `passed` | 随模块业务改动分批消化；先加数量基线 | OPEN |
| DEBT-GOV-002 | 引擎 | 规则前置期（`planned`）豁免未进引擎，`BR-SYS-DATA-004` 仍为硬编码豁免 | 引擎改造窗口 | OPEN |
| DEBT-GOV-003 | 引擎 | boundary 必填 key（`does_not=` / `effect=` 子类型 / UTIL `own_decision`）未校验 | 下次改 boundary 校验 | OPEN |
| DEBT-GOV-004 | 引擎 | Scope 钩子 fail-open 无补偿：`SCOPE_GUARD_DEGRADED` 与空闲态指针不一致 fail-closed 未实现 | scope 脚本改造 | OPEN |
| DEBT-GOV-005 | 引擎 | 三处隐式豁免：`CLIENT_OUT_OF_SCOPE_RULES`、`GOVERNED_DIRS`、`EXEMPT_HEADER` 文本豁免 | 豁免迁注册表 | OPEN |
| DEBT-GOV-006 | 格式 | Issue Trace 三方格式不一致：ADU 十一项 / 引擎四段英文 / 实践四段中文（存量 414 份） | 人类裁决后一次性迁移 | OPEN |
| DEBT-GOV-007 | 引擎 | 语义审计候选 767 条；ADU 已改为 changed_files 裁剪，引擎仍输出全量且无过滤参数 | audit 增加 `--files` 过滤 | OPEN |
| DEBT-GOV-008 | 卫生 | 生成器毫秒级时间戳，导致 `governance:generate` 空跑也必产生 diff | 下次改 generate | OPEN |
| DEBT-GOV-009 | 卫生 | 全库其他台账仍存在变更记录日期倒序/版本重复 | 触达该台账时顺带修 | OPEN |
| DEBT-GOV-010 | 规则 | 文档编号枚举缺 `I/S/V/L`（47 份 A 档文档落在枚举外） | — | **CLOSED**（ADU v1.25 §2.2） |
| DEBT-GOV-011 | 规则 | ADUS 文档头 `CORE-GOV-01` 不符 §2.2，上游约束 `CORE-GOV-00` 悬空 | — | **CLOSED**（本轮改为 `CORE-C-R-01`） |
| DEBT-GOV-012 | 规则 | 三处引用 ADP 已删除的 Gate（`GOVERNANCE_UPDATE_GATE` / `VALIDATION_GATE` / `TRACE_GATE`） | — | **CLOSED**（ADU v1.25 §4/§5/§6） |
| DEBT-GOV-013 | 规则 | REQ_MAP 校验标注 `enforcement: deferred`，引擎实际已实现 | — | **CLOSED**（ADU v1.25 §3.2） |

### 2.1 DEBT-GOV-001　负空间存量（最大单笔）

- **规模**：`governance:audit` 当前输出 `block_unannotated: 1357`，同时 777 个 `@GOV` 块。
- **为何不能一次性清**：逐个人工补标注的收益低于成本，且多数符号属于 UI 展示层与内部实现。
- **偿还方式**（三步）：
  1. 引擎侧加**数量基线棘轮**：以模块为单位记录 `block_unannotated` 基线，新增一律失败；
     基线只能单调下降。基线存放于 `test_governance_path` 指向的注册表或独立 baseline 文件。
  2. 每个 `CODE_CHANGE` 触达某模块时，顺带把该模块内的候选符号分类
     （`VALID_EMPTY` / `CALLER_OWNS_RULE` / `RULE_MISSING` / 标注延期）。
  3. 允许使用 §5.3.1 标注延期清单做**精确豁免**，禁止用文件名或文本匹配豁免。
- **关闭证据**：基线棘轮上线，且 `block_unannotated` 总量连续三次治理变更单调下降。

### 2.2 DEBT-GOV-006　Issue Trace 格式三方不一致（需人类裁决）

| 来源 | 格式 |
|------|------|
| ADU §6.2 | 十一项：用户可见症状 / 入口点 / 相关规则 / 相关链路 / 生产者块 / 消费者块 / 空规则块 / boundary 假设 / 运行时假设 / 不变量破坏 / 验证计划 |
| 引擎 `runIssueScopeAudit` | `Allowed Files` / `Forbidden Files` / `Expected Behavior` / `Validation Commands`（英文段） |
| 项目实践 `.governance/issues/*.md` | 1 任务目标与范围 / 2 涉及模块与静态规则 / 3 允许修改与禁止触碰边界 / 4 验证计划（中文段） |

- **现状**：对最新一份 Issue Trace 运行 `governance:audit --issue` 会得到
  `Issue Trace structure: failed`，`malformed_fields` 恰为引擎期望的四个字段。
- **待裁决**：以哪一方为准。建议以「实践四段 + Scope Lock 块」为准，重写 ADU §6.2 与引擎校验，
  避免迁移 414 份存量文件；若以十一项为准，则需一次性迁移存量并同步引擎。
- **关闭证据**：ADU §6.2、引擎校验、存量文件三者格式一致，且 `--issue` 审计对存量抽样全绿。

## §3 偿还节奏

1. **不做一次性还债**。债务随业务进度偿还，避免与功能交付争抢窗口。
2. **引擎类债务集中批量改**：DEBT-GOV-002 / 003 / 004 / 005 / 007 / 008 合并到下一次
   治理脚本改造窗口，一次改完并同批更新本文状态。
3. **存量类债务按模块摊薄**：DEBT-GOV-001 只在对应模块发生 `CODE_CHANGE` 时处理该模块切片。
4. **需要人类裁决的先挂起**：DEBT-GOV-006 在裁决前只登记、不动手。
5. 每笔债务关闭时，必须在 §2 表格更新状态并在 §4 增补一行，写明验证命令与结果。

## §4 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初始版本（GOV-RULES-ALIGN-01）。登记 13 项：OPEN 9 项（001–009）、CLOSED 4 项（010–013，本轮规则层修订直接清偿）；建立"按业务进度偿还 + 引擎类批量改 + 存量按模块摊薄"的偿还节奏。 |
