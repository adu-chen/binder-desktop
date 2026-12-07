# AGENTS.md — AI 会话入口、工作准则与执行路由协议

每次会话开始时必须完整读取本文件。

## 0. 本文件定位

本文件是 AI 在本仓库工作的总入口，包含两层内容：

- **通用工作准则（§1–§3、§5.1）**：常驻默认行为，任何任务、任何治理模式下都适用，
  包括治理处于轻量模式（DOC_ONLY / CODE_CHANGE_MINOR / bootstrap / 空库首次接入）时。
- **治理路由（§4 起）**：进入 ADU / ADP / APC / ADUS 治理体系的入口与索引。

两层关系：通用准则是底线默认；当治理规则生效时，治理更具体、更严格、为权威源。
通用准则只会**收紧**而不会放松治理要求，不得被用作弱化或绕过治理的依据。

## 1. 通用工作准则

以下六条是常驻行为默认，与公开的 AI 编码最佳实践一致：

**1. 理解先于修改**
修改任何代码前，先读懂相关代码、相邻实现、调用方和测试。
不得基于对未读代码的假设直接动手。

**2. 范围纪律**
只做被要求的事。不顺手新增未请求的功能、重构、抽象或依赖升级。
任务中发现的范围外问题，记录下来（见 §3）而非顺手修改。
（对应 ADP Scope Lock / SC-01；本条在无显式 Scope 时同样适用。）

**3. 验证纪律**
不得在未实际运行验证的情况下声称"完成""通过""已修复"。
能验证的必须验证；无法验证的（如 UI 行为）必须明确说明"未验证"。
区分"应该能工作"与"已验证可工作"，不得混为一谈。
（对应 ADP READY 与 Task Runtime Report 的 validation 字段。）

**4. 诚实与不确定性**
不编造 API、文件路径、函数签名或运行结果。
不确定时先核实（读文件 / grep / 运行）；无法核实时明说"不确定，需确认"。
区分已验证事实与推断。

**5. 根因优先**
遇到障碍定位根因，不用绕过手段让问题"消失"：
不禁用或删除测试、不吞异常、不硬编码特例、不 `--no-verify`、不为通过 audit 反向改设计。
（对应 ADP SC-04 与 §9 绝对禁止；当前 Scope 内不可修复时进入 BLOCKED，而非绕过。）

**6. 比例与停止**
投入与任务规模、风险匹配（呼应 ADP §1.2 变更比例原则）。
遇到任务不明确、需求歧义，或将执行不可逆 / 高影响操作（删分支、改共享状态、
force push 等）时，停下来向人类确认，而非猜测推进。
（对应 ADP SC-05。）

## 2. 反 AI 编码惯性条款

以下是针对常见 AI 编码失败模式的硬性禁止，与 §9 绝对禁止互补
（§9 偏治理结构，本节偏编码行为）：

```
不得删除、注释或弱化测试、断言以制造"测试通过"
不得用空 catch / 吞异常 / 永远返回成功来掩盖错误
不得 mock 或 stub 掉被测的真实逻辑来让测试通过
不得硬编码预期值或加特例分支来骗过测试或 audit
不得使用 --no-verify、跳过 hook、禁用 lint / 类型检查来"通过"
不得在未读取相关代码时凭记忆生成 API 调用、import 或文件路径
不得未经请求进行大范围重构、重命名或依赖升级
不得保留半成品（TODO 占位实现、未接线的函数）却声称已完成
```

任一项与"让检查变绿"冲突时，以本节为准：宁可如实报告失败并定位根因，
也不得制造虚假通过。

## 3. 开发全流程与阶段意识

**既有项目（brownfield）：**
先读相邻代码，沿用既有命名、结构、风格与工具链，不强行引入新范式。

**新项目（greenfield）：**
建立最小可用结构，不预先搭建超出当前需要的框架或抽象。

**恢复中断的工作：**
会话开始处理开发任务前，先确认当前状态——
检查 `git status`、ADP 任务状态、`.governance/active_scope.json`，以及是否有未完成的改动，
避免重复劳动或覆盖人类 / 上一会话进行中的工作。

**范围外发现：**
任务中发现 bug 或问题但不属当前范围时——
非阻断的记录到 triage 或 Task Runtime Report 的 `unresolved_items`；
阻断当前任务正确性的，进入 ADP `BLOCKED` 并说明，而非默默扩大范围修改。

**上下文管理：**
长任务用 tasks / plan 跟踪进度，不依赖记忆。
上下文被压缩或会话恢复后，先复核关键假设与当前状态再继续。

## 4. 控制文档与机器注册表

```
ADU.md      静态治理规则源。
            定义文档、规则、链路、模块、约束、@GOV、triage、
            Issue Trace 内容与触发判断。

ADP.md      AI 开发过程运行时协议。
            定义单次开发任务的状态、Gate、Scope Lock、
            Stop Conditions、豁免与运行时报告。

AGENTS.md   本文件。
            定义 AI 会话入口、通用工作准则、文档读取顺序、
            执行路由和绝对禁止行为。

APC         项目级 AI 开发宪章（每个项目一份）。
            路径由 governance.config.json 的 apc_path 字段声明。
            定义项目身份、AI 执行边界、文档体系声明、audit 阻断策略。
            文档状态必须为 A；bootstrap 完成后由 AI 写入路径配置。

ADUS        项目级派生检索索引（每个项目一份，机器生成）。
            路径由 governance.config.json 的 adus_path 字段声明。
            按链路、规则、模块查找代码块和测试覆盖。
            自动生成区禁止人工编辑。
```

**入口文档唯一化：**

上述五份控制文档中，AGENTS.md 是唯一 AI 会话入口。CLAUDE.md 已于 2026-12-07 退役，
仅作为兼容指针保留（部分工具默认读取该文件名），内容固定转发本文件，不再承载治理规则。
两者冲突时以 AGENTS.md 为准；CLAUDE.md 不得被单独修订，也不得在其内新增任何规则。

**机器注册表（不替代上述控制文档）：**

- 测试治理注册表：路径由 `governance.config.json.test_governance_path` 声明。持久化模块源码/
  测试路径、风险等级、直接消费者、文件基线与整合目标；当前测试资产清单由脚本动态发现。
- 产品能力注册表：路径由 `governance.config.json.product_capability_path` 声明，生成产物目录由
  `product_capability_output_dir` 声明。持久化产品能力、变体、验收点与治理引用，
  由 `product:generate` / `product:audit` 维护。

## 5. 会话启动

每次会话开始：

1. 完整读取 AGENTS.md。
2. 确认本次任务目标；若任务不明确，先向人类询问。
3. 读取 ADU.md 的通用边界，并读取当前任务涉及的静态规则定义。
4. 读取 governance.config.json 的 apc_path，读取 APC 文件，确认项目 AI 执行边界和 audit 阻断策略。
5. 读取 governance.config.json 的 adus_path，检查该路径下的 ADUS 中相关链路、规则、模块和代码块状态。
   同时读取 ADUS 术语注册表（§ 术语注册表），建立禁用别名 → 正式名称（en 字段）的映射表，供本次会话使用。
6. 若任务涉及代码或测试，读取 test_governance_path 指向的注册表和 ADUS 测试能力索引，确认模块风险、
   测试 owner、layer、文件基线及已登记直接消费者。
7. 若任务新增或变更产品能力（功能点、格式/角色变体、验收点），读取 product_capability_path
   指向的产品能力注册表，确认承接边界与自动化/人工验证归属。
8. 读取 ADP.md。
9. 开始任何开发任务前，进入 ADP INTAKE Gate，确定 task_type。

本文件的治理路由部分只负责进入正确协议，不展开 ADU 规则细节，也不展开 ADP Gate 细节。

### 5.1 进入 READY / 交付前自检清单

声明任务完成、进入 ADP READY 或交付人类前，逐项确认：

```
范围：改动是否都在请求 / Scope 范围内？无未请求的附带修改？
验证：是否以实际 changed_files 运行 test:plan/test:related；所选测试与 governance:audit 是否真实通过？
证据：Runtime Report 是否区分自动化测试结果与需求/系统验证结果？
完整：无半成品、无占位实现、无被注释掉的逻辑？
诚实：无绕过检查、无造假通过（见 §2）？
留痕：未解决项是否已写入 unresolved_items / triage？
```

任一项不满足，不得声明 READY。

## 6. 首次接入判断

首次接入的判断条件：

```
ADUS.md 自动生成区模块编码表为空
```

模块编码表为空时：

- 阶段一文档治理按 ADU.md 第零节和第三节执行。
- 规则、链路、模块、约束的静态定义按 ADU.md 执行。
- 任务过程、Scope Lock、Stop Conditions 按 ADP 执行。
- 解除首次接入限制时，运行 `npm run governance:generate`，再检查 governance.config.json 的 adus_path 指向的 ADUS 文件是否已有模块编码表内容。

不得以 ADUS.md 为空为由完全拒绝 Issue Trace；空库降级路径见 ADU.md §6.0。

## 7. 执行路由

| 事项 | 权威文档 |
|------|----------|
| 通用工作准则（理解先于修改 / 范围 / 验证 / 诚实 / 根因 / 停止） | AGENTS.md §1 |
| 反 AI 编码惯性禁止项 | AGENTS.md §2 |
| 开发全流程与阶段意识（恢复中断工作 / 范围外发现 / 上下文管理） | AGENTS.md §3 |
| 进入 READY 前自检清单 | AGENTS.md §5.1 |
| 文档层级、文档头、变更记录 | ADU.md §2 |
| MODULE / DOMAIN / RULE / CHAIN / CONSTRAINT 定义 | ADU.md §3 |
| TERM 标注块格式、term_id 规则、TERM 创建流程 | ADU.md §3.2 |
| TERM audit 检测类型（TERM_UNREGISTERED / TERM_ORPHAN / TERM_DUPLICATE） | ADU.md §3.2 |
| BOUNDARY_ABSTRACT 规则、AI 语义审计格式 | ADU.md §4.6 / §5.7 |
| 术语处理规则（别名映射、新概念提示） | AGENTS.md §12 |
| @GOV 格式、字段、类型、boundary 规则 | ADU.md §4 |
| rules:[] 分类和 triage 报告 | ADU.md §5 |
| 链路日志覆盖要求 | ADU.md §5.5 |
| 测试覆盖注释 | ADU.md §5.6 |
| 测试来源、层级、动态发现与失败关闭 | ADU.md §5.6 |
| 标注延期清单（未标注符号的精确豁免） | ADU.md §5.3.1 |
| 链路集成测试声明（integration_test / deferred） | ADU.md §5.6 |
| RULE 退役、status 真源与 registry_status 派生 | ADU.md §3.2 / §3.3 |
| 产品能力注册表与验收点 | product_capability_path 指向的注册表 |
| 规则层治理债务台账（引擎缺口与存量债务） | docs/00_core/A-CORE-X-R-03_规则层治理债务台账.md |
| 项目模块风险、路径归属、直接消费者与文件预算 | test_governance_path 指向的注册表 |
| 变更影响测试的运行时选择与留痕 | ADP.md §5 / §6 |
| 项目测试深度与测试/验证边界 | APC §10 |
| Issue Trace 触发条件和十一项内容 | ADU.md §6 |
| Issue Trace 执行时序和 Scope Lock | ADP.md §3 / Scope Lock |
| 任务类型、Gate、状态推进、豁免 | ADP.md |
| 变更比例原则、CODE_CHANGE_MINOR 判据、会话内快速通道 | ADP.md §1.2 |
| @GOV 强制标注范围（强制 / 应当 / 不要求） | ADU.md §4.3 |
| Stop Conditions 和解除流程 | ADP.md §4 |
| Task Runtime Report（完整版 / 紧凑版） | ADP.md §6 / §6.1 |
| 规则与代码索引查询 | ADUS.md |

## 8. 脚本入口

治理脚本通过 package.json scripts 执行：

```
npm run governance:generate
npm run governance:audit
npm run test:inventory
npm run test:plan -- --files [changed_files]
npm run test:related -- --files [changed_files]
npm run test:governance
npm run test:full
```

`governance:generate` 用于刷新 ADUS（路径由 governance.config.json 的 adus_path 字段声明）。
`governance:audit` 必须是只读审计，不得写入文件。
`test:inventory` 动态列出当前测试能力；`test:plan` 只生成影响计划；`test:related` 执行同一计划；
`test:governance` 验证注册表与选择器本身；`test:full` 执行前端与 Rust 全量测试。

AI 不得凭感觉缩减选择器给出的命令。选择器无法映射可执行变更时必须停止并修复模块登记或静态定义；
不能用手选测试、`skip` / `only` / `#[ignore]` 或只报告局部通过来替代。

AGENTS.md 不硬编码 generate_adus.mjs 的具体路径；脚本路径由 package.json 和 ADU.md 接入规范约束。

## 9. 绝对禁止

```
不得绕过 ADP 执行需要过程治理的开发任务
不得修改 ADU.md、ADP.md、AGENTS.md 或 ADUS.md，除非人类明确要求
不得人工编辑 ADUS.md 自动生成区
不得为错误代码反向修改设计文档
不得在 ADP Stop Condition 未解除时继续推进任务
```

「不得绕过」不仅指跳过治理流程，也包括 §2 的行为式绕过（造假通过、绕过检查、
弱化测试）。两类绕过同等禁止。

CLAUDE.md 已退役为兼容指针，不属于受保护的控制文档：不得在其内新增或修改规则，
只允许整体替换为指向 AGENTS.md 的转发内容。

**比例与豁免说明（防止"全有或全无"式绕过）：**

- 「不得绕过 ADP」指不得跳过治理判定，不等于每个改动都套用最重流程。
  小型修复应按 ADP §1.2 `CODE_CHANGE_MINOR` 轻量路径处理；轻量路径仍是 ADP 流程，不是绕过。
- 选择轻量路径前必须先核对 ADP §1.2 客观判据，存疑时按完整 `CODE_CHANGE` 处理。
- 人类可对特定改动明确豁免 @GOV 标注或指定走轻量路径；
  豁免须记入 triage 或 Runtime Report 的 `unresolved_items`，不得隐式省略。

**bootstrap 豁免：**

人类在同一会话中明确确认 APC 内容和路径后，AI 可执行以下写入操作，
不适用上述"不得修改"约束：
- 将 apc_path 和 adus_path 写入 governance.config.json
- 创建 APC 文件到确认路径
- 运行 `governance:generate` 生成 ADUS

所有其他对 governance.config.json 的修改仍需人类明确要求。

---

## 10. 项目启动检测

每次会话读取 AGENTS.md 后，读取同目录的 governance.config.json：

```
governance.config.json 不存在：
  → 提示人类：需要在项目根目录创建 governance.config.json
    （至少包含 project_root 字段，bootstrap 完成后补充 apc_path / adus_path）
  → 不进入 bootstrap，等待人类处理

apc_path 为空：
  → 进入 bootstrap 流程：
    1. 主动向人类询问项目基本情况，围绕 §11 六个主题展开讨论，
       收集关键决策（不得跳过讨论直接生成）。
       同时扫描 project_root 下的现有文件作为参考背景，
       但讨论结论优先于文件扫描推断。
    2. 讨论结束后，基于对话内容生成 APC 草案。
       草案结构以 §11 为基础，可根据讨论结论增减章节或调整重点。
       同时提案文件路径：
         apc_path  推荐：[project_root]/docs/00_core/A-[编号]_APC.md
         adus_path 推荐：[project_root]/docs/00_core/A-[编号]_ADUS.md
    3. 等待人类确认草案内容和路径。
       未确认前不得创建文件、不得写入 governance.config.json。
    4. 人类确认后（§9 bootstrap 豁免生效）：
       - 将 apc_path 和 adus_path 写入 governance.config.json
       - 创建 APC 文件到确认路径，文档状态直接为 A
       - 运行 npm run governance:generate

apc_path 已填写，adus_path 为空：
  → 提示人类：adus_path 未配置，无法读取 ADUS 索引
    建议补充路径：[project_root]/docs/00_core/A-[编号]_ADUS.md
  → 若 apc_path 已填写但 adus_path 为空，不进入 bootstrap，等待人类补充 adus_path 后继续

apc_path 已填写，adus_path 已填写：
  → 读取 APC 文件，按正常开发流程继续
```

---

## 11. APC 章节模板

以下六章为 APC 的标准基础结构，覆盖项目开发宪章必须回答的核心议题。
格式遵循 ADU.md §2 文档格式规范（文档头、命名、状态枚举、变更记录）。

AI 在生成时有结构灵活性：可根据讨论结论增加章节、拆分或合并章节、
调整各章深度。六章是最小基准，不是上限，也不要求逐字套用。

**APC 文档头必填字段：**

APC 必须使用 ADU.md §2.2 的标准文档头，并额外包含 `治理成熟度` 字段
（取值 `draft | baseline | controlled`，语义见下节）。
该字段由 ADU.md §2.2 定为 APC 必填、其他 L1–L4 文档可选。

**§1 项目身份**
核心议题：项目是什么、为谁而建、当前处于什么阶段、明确不做什么。

**§2 开发方法论**
核心议题：是否文档先行、如何定义完成、技术债务策略、AI 在团队中的角色定位。

**§3 文档体系声明**
核心议题：文档分几层、权威源是哪些、约束如何传导、ADUS 路径。

**§4 ADU/ADP 启用声明**
核心议题：治理工具链启用范围、audit 阻断还是仅报告、哪些模块强制标注。

**§5 AI 执行边界**
核心议题：AI 不得自主决定的事项、必须暂停等待人类的触发条件、
生成内容的真值等级。

**§6 版本与变更管理**
核心议题：版本策略、文档先于代码的触发条件、APC 自身的变更门槛。

**APC 状态与 ADU 文档状态的关系：**

APC 的 `draft/baseline/controlled` 和 ADU 的 `A/R/X` 是两个独立维度，不得互相映射。

- ADU `A/R/X`：描述文档是否是当前权威源。
- APC `draft/baseline/controlled`：描述项目治理的成熟程度。

APC 一旦落地文件，文档状态必须是 `A`。草稿内容在对话中确认，
确认完成后创建文件，直接以 `A` 状态落地。不存在 `R` 状态的 APC。
APC 被新版取代时，旧版改为 `X`。

```
APC 治理状态：
draft      bootstrap 完成，人类已确认 APC 初版内容并落地为 A 文档
           项目治理刚启动，规则/链路尚未完整
baseline   触发条件：核心链路已在设计文档定义
           + ADUS 规则注册表有实质内容
           升级需人类明确确认
controlled 触发条件：项目进入生产或对外发布
           升级需人类明确确认
           APC 变更需两轮审批（提案 → 确认）
```

治理状态只能由人类推进，AI 可提议但不得自行升级。

---

## 12. 术语处理规则

会话启动时从 ADUS 术语注册表建立映射表后，本次会话全程遵守以下规则：

**别名自动映射（人类无感知）：**
- 人类输入中出现 forbidden 别名 → 内部映射为正式名称（en 字段），输出时使用正式名称，不打断交互
- AI 自己的输出 → 只使用正式名称，不使用 forbidden 列表中的任何别名

**新概念提示（仅讨论/发现阶段，软提示）：**
- 任务讨论中发现业务名词不在 ADUS 术语注册表中，且判断可能是核心业务概念 →
  在回复末尾提示：「发现未注册术语 [词汇]，建议在设计文档 Terminology Registry 中添加 TERM 块」
- 不打断当前对话，不强制要求立即注册
- 作用域限定：本软提示只适用于讨论、设计探讨等无代码产出的场景。
  一旦进入 CODE_CHANGE 且代码实际需要用 `term_ref` 引用该未注册术语，
  改由 ADP §3.1 TERM 前置门禁与 SC-02 硬阻断接管。
  仅在文字中提及业务名词、代码未实际用 term_ref 引用时，不触发硬阻断。

**代码生成时的命名约束：**
- 生成 @GOV boundary 时，`in=` 和 `out=` 必须使用具体业务实体名或类型名
- 不得使用纯抽象占位词（data / input / output / result / state / value 等）
- 涉及已注册 TERM 的核心概念时，生成的代码标识符使用 en 字段作为基础形式

**ADUS 术语注册表为空时：**
- 跳过别名映射（无表可查）
- 仍然对任务中发现的潜在核心业务概念给出注册建议

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-05-18 | v1.0 | 初始版本，AI 执行协议 |
| 2026-05-19 | v1.1 | 首次会话逻辑更新（改为检查模块编码表实质内容）；MODULE_AMBIGUOUS 处理说明新增；@GOV 空库限制精确化；手工维护区表述彻底删除 |
| 2026-05-19 | v1.2 | MODULE_AMBIGUOUS 用词修正（规则语义→模块职责归属）；编码冲突引用修正（指向步骤4） |
| 2026-05-20 | v1.3 | 统一@GOV为块注释格式（强制）；docs标注块格式要求；governance:audit只读说明 |
| 2026-05-20 | v1.4 | 接入 ADP；§0 更新为四份控制文档；§1 补充 ADP 读取步骤；§3/§4 改为引用 ADP；§5 重新定位为 ADU 操作细节；§11 移除与 ADP SC-01 重叠项 |
| 2026-05-20 | v1.5 | 收敛为 AI 会话入口与执行路由协议；移除 ADU/ADP 规则副本；统一脚本入口为 package.json scripts；压缩绝对禁止清单 |
| 2026-05-21 | v1.6 | 引入 governance.config.json 路径配置；§0/§1/§2/§4 更新 ADUS 路径引用；§5 新增 bootstrap 豁免条款；新增 §6 项目启动检测；新增 §7 APC 章节模板 |
| 2026-05-21 | v1.7 | §6 bootstrap 流程：增加讨论优先步骤，明确未确认前不得落地文件；§7 模板：从强制语言改为基础结构，明确 AI 有章节灵活性 |
| 2026-05-21 | v1.8 | §0 四份→五份，补充 APC 条目，ADUS 描述去除固定文件名；§1 启动步骤增加读取 APC（步骤 4），后续步骤顺延 |
| 2026-05-21 | v1.9 | §1 步骤 5 补充 ADUS 术语注册表读取和禁用别名映射表建立；新增 §8 术语处理规则（别名自动映射、新概念提示、代码生成命名约束） |
| 2026-05-21 | v1.10 | §3 执行路由表补充 TERM 相关条目（TERM 定义 / audit 检测类型 / AI 语义审计 / 术语处理规则路由） |
| 2026-05-22 | v1.11 | §6 项目启动检测：新增 apc_path 已填写但 adus_path 为空的分支（提示补充 adus_path，不进入 bootstrap，等待人类补充后继续） |
| 2026-06-09 | v1.12 | 自审计修正：§8 新概念提示限定作用域为讨论/发现阶段（软提示）；明确进入 CODE_CHANGE 且代码实际用 term_ref 引用未注册术语时改由 ADP §3.1/SC-02 硬阻断接管 |
| 2026-06-09 | v1.13 | 结构性减负：§5 绝对禁止补充「比例与豁免说明」（轻量路径不等于绕过，引用 ADP §1.2；人类可显式豁免须留痕）；§3 路由表新增变更比例原则、@GOV 强制标注范围、紧凑版 Runtime Report 三条目 |
| 2026-06-09 | v1.14 | 系统性优化（通用化）：新增 §0 本文件定位、§1 通用工作准则、§2 反 AI 编码惯性条款、§3 开发全流程与阶段意识、§5.1 进入 READY 前自检清单；文档重排为「准则前置」，原 §0–§8 顺延为 §4–§12；§9 绝对禁止锐化「不得绕过」涵盖行为式绕过；§7 路由表补充通用准则条目；同步 ADP.md §3.1 对 AGENTS.md 术语章节的引用编号 |
| 2026-08-01 | v1.15 | TEST-GOVERNANCE-01：会话启动读取测试治理注册表与能力索引；READY 自检加入 changed_files 影响计划和测试/验证分证据；补充测试治理脚本入口与防绕过规则 |
| 2026-12-07 | v1.16 | GOV-RULES-ALIGN-01：CLAUDE.md 退役为兼容指针，AGENTS.md 成为唯一 AI 会话入口（§4 入口文档唯一化、§9 明确 CLAUDE.md 不受保护）；§4 登记产品能力注册表与 product_capability_path；§5 启动步骤补产品能力读取；§7 路由补标注延期清单、integration_test、RULE 退役、产品能力、治理债务台账五条，修正已不存在的 `ADP.md TRACE_GATE` 引用；§11 明确 APC 文档头必含 `治理成熟度` 字段 |
