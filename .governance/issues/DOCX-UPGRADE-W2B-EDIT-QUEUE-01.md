---
文档编号：CORE-ISSUE-DOCX-UPGRADE-W2B-EDIT-QUEUE-01
文档状态：A
负责模块：ED / AG
文档职责：Binder DOCX 升级 Wave 2b（EditQueue 多选区排队锚点：ProseMirror 装饰锚点追踪 + blockId 解析 + 自底向上批量提交至 AgentTurn）的 Issue Trace 与 Scope Lock
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-ED-M-T-01_编辑器技术设计.md、A-AG-M-T-01_代理技术设计.md、src/components/prv/GENOFFICE-NOTICE
直接承接：DOCX 升级 Wave 2b 实现与自动化验证（长文流式起草通道另行独立切片 W2c）
使用边界：定义 Wave 2b 问题溯源、11 项 Issue Trace、Scope Lock 与验证计划；confirmation 为 PENDING 时不得修改任何业务代码文件
---

# Issue Trace & Scope Lock — DOCX-UPGRADE-W2B-EDIT-QUEUE-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `DOCX-UPGRADE-W2B-EDIT-QUEUE-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `VALIDATION` |
| `status` | `VALIDATION`（Wave 2b 自动化与本范围治理零违规；全仓 `governance:audit` 仅余工作树既有未提交 XLSX 规则与 `__green_probe.test.tsx`） |
| `scope_mode` | `explicit` |
| `confirmation` | `YES`（2026-11-25 人类回复「确认」） |
| `term_pre_gate` | 通过：复用既有已注册业务术语（`EditorDecoration`、`SelectionRef`、`Block`、`AgentTurn`、`ProposalBatch`、`PendingDiff`）；新增 `AiQueueAnchorsExtension` / `EditQueueItem` 属前端交互实现符号，不引入未注册业务 `term_ref` |

---

## 11 项 Issue Trace（ADU §6）

1. **用户可见症状**：
   - 在审阅长篇 `BDocx` 文档时，用户常常需要在多处不同段落/表格上分别标记修改意图，但目前每次只能发一轮单选区对话或手工在输入框里逐段描述位置，多轮串行沟通效率低，且多次修改容易出现行号/块序漂移。

2. **入口点**：
   - 新增 [`src/components/ed/extensions/AiQueueAnchorsExtension.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/AiQueueAnchorsExtension.ts)：基于 `Decoration.inline`（Apache-2.0 借鉴 GenOffice `ai-queue-anchors.ts`）追踪最多 10 处排队选区锚点，随编辑字符级映射、不进入文档模型、不产生脏态、不污染 DOCX。
   - 扩展注册 [`src/components/ed/extensions/index.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/index.ts)：挂载 `AiQueueAnchorsExtension`。
   - 新增 [`src/services/edEditQueue.ts`](file:///Users/imatstarbucks/binder/src/services/edEditQueue.ts)：按 `docPath` 隔离的排队状态存储、`EDIT_QUEUE_MAX = 10` / `EDIT_INSTRUCTION_MAX = 500` 守卫、实时解析每条锚点的最新 `blockIds` + `startIndex/endIndex` + 实时文本摘录（目标被删时标记为 `stale`）、点击跳转选区 `selectionForQueueAnchor`，以及**自底向上**排序生成批次指令 `buildEditQueuePrompt`（确保前序修改不位移后续块索引）。
   - 新增 [`src/components/ag/EditQueueBar.tsx`](file:///Users/imatstarbucks/binder/src/components/ag/EditQueueBar.tsx) 并在 [`src/components/ag/Composer.tsx`](file:///Users/imatstarbucks/binder/src/components/ag/Composer.tsx) 中展示活动文档的排队修改条（支持点击跳回编辑器锚点、单条删除、清空、以及「一次提交（N 项）」直接发起标准 `AgentTurn`）。
   - 在 [`src/components/ed/Editor.tsx`](file:///Users/imatstarbucks/binder/src/components/ed/Editor.tsx) 选区上下文菜单中增加「加入排队修改」入口，并在 [`src/styles.css`](file:///Users/imatstarbucks/binder/src/styles.css) 添加 `.ai-queue-anchor` 轻量装饰样式。
   - 更新 [`src/components/prv/GENOFFICE-NOTICE`](file:///Users/imatstarbucks/binder/src/components/prv/GENOFFICE-NOTICE) 记录 Apache-2.0 参考来源。

3. **相关规则**：
   - `BR-ED-DATA-001`（`blockId` 稳定锚定）
   - `BR-ED-DATA-003` / `X-FORBID-005`（纯 `EditorDecoration` 呈现层，不改文档模型、不产脏态、不阻挡编辑）
   - `BR-AG-STATE-001` / `BR-AG-DATA-001`（批量提交仍经标准 `AgentTurn` + `CapabilityGrant` + `PendingDiff`/`DiffCard` 裁决，绝不绕过 DE 写盘）

4. **相关链路**：
   - `ED-DECOR`（排队选区装饰层锚点映射）
   - `ED-EDIT`（读取当前选区、解析 `blockId`、点击回跳聚焦）
   - `AG-TURN`（自底向上打包提交至既有代理回合发送入口）

5. **生产者块**：
   - `src/components/ed/extensions/AiQueueAnchorsExtension.ts`（`BR-ED-DATA-003-RB-ED-ED-DECOR-093`）
   - `src/services/edEditQueue.ts`（`BR-ED-DATA-001-RB-ED-ED-EDIT-094`）

6. **消费者块**：
   - `src/components/ed/Editor.tsx`（选区入队入口）
   - `src/components/ag/EditQueueBar.tsx` / `src/components/ag/Composer.tsx`（队列展示、跳回定位、一键提交）

7. **空规则块**：
   - 新增核心模块均标注 `@GOV` 映射至 `BR-ED-DATA-003` / `BR-ED-DATA-001`，不产生 `rules: []` 债务。

8. **boundary 假设**：
   - 锚点仅存于编辑器运行时装饰层，保存 `BDocx` 或关闭标签时绝不向 HTML/OOXML 写入任何自定义标记。
   - 队列按 `docPath` 隔离；仅对活动可编辑文档生效，原生只读 `.docx` 预览不提供入队写入口。
   - 队列提交复用既有 `AgentTurn` 发送链路，所有修改产出均继续走 `PendingDiff` / `DiffCard` / `GreenReview` 裁决。

9. **运行时假设**：
   - 纯前端 ProseMirror + React 状态实现，零后端改动、零新增第三方依赖。

10. **不变量风险**：
    - 用户在入队后手工编辑/删除文档：必须通过 `DecorationSet.map(tr.mapping, tr.doc)` 自动跟踪位置；若锚点折叠为空（`from >= to`），`resolveQueueItem` 必须返回 `target: null`（UI 显示「目标已删除」且提交时自动过滤，不把失效锚点发给模型）。
    - 队列上限（10 条）与指令长度上限（500 字符）必须在 `edEditQueue.ts` 硬拦截，防止超预算撑爆单轮模型上下文。

11. **验证计划**：
    - 在 `src/components/ed/extensions/EditorExtensions.test.ts` 或 `src/services/edOperations.test.ts` 新增 Wave 2b 完整自动化单测：
      1. 锚点入队 → 在锚点前插入/删除文本 → 锚点字符级精准迁移，不产生文档脏态。
      2. 删除锚点覆盖的全部文本 → `resolveQueueItem` 准确识别 `target: null`（失效），提交时自动剔除。
      3. `buildEditQueuePrompt` 严格按文档位置**自底向上**排序并附带每条目标的真实 `blockId` 与最新摘录。
      4. 超过 `EDIT_QUEUE_MAX = 10` 或空指令/超长指令时拒绝入队。
    - 硬门验证：`npx tsc --noEmit`、`npx vitest run src/services/edOperations.test.ts src/components/ed/extensions/EditorExtensions.test.ts src/components/ag/AgentUI.test.tsx`、`npm run test:plan`、`npm run governance:generate`、`governance:audit`。

---

## Scope Lock（已确认）

```yaml
task_type: CODE_CHANGE
scope_id: DOCX-UPGRADE-W2B-EDIT-QUEUE-01
confirmation: YES
scope_reason: Wave 2b 聚焦 EditQueue 多选区排队锚点（装饰层漂移追踪、blockId 解析、自底向上批量提交至 AgentTurn），零后端改动、零新增依赖，完全复用既有 DE 裁决链。
allowed_files:
  - src/components/ed/extensions/AiQueueAnchorsExtension.ts  # 新增：ProseMirror 装饰层锚点扩展
  - src/components/ed/extensions/index.ts                    # 注册 AiQueueAnchorsExtension
  - src/services/edEditQueue.ts                              # 新增：EditQueue 状态、解析、跳转与自底向上批次生成
  - src/components/ag/EditQueueBar.tsx                       # 新增：Composer 上方排队修改条 UI
  - src/components/ag/Composer.tsx                           # 接线 EditQueueBar 与一键批量提交
  - src/components/ed/Editor.tsx                             # 选区菜单增加「加入排队修改」入口
  - src/styles.css                                           # .ai-queue-anchor 与 EditQueueBar 样式
  - src/components/prv/GENOFFICE-NOTICE                      # 补充 Apache-2.0 参考声明
  - src/services/edOperations.test.ts                        # 新增 Wave 2b 队列/锚点/自底向上排序单测
  - docs/00_core/A-CORE-C-R-01_ADUS.md                       # 仅由 governance:generate 自动刷新
  - .governance/issues/DOCX-UPGRADE-W2B-EDIT-QUEUE-01.md
  - .governance/active_scope.json                            # 仅在人类 confirmation=YES 后登记工作包
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src-tauri/**                                             # Wave 2b 纯前端实现，不触碰 Rust 后端
```

---

## Task Runtime Report（Wave 2b · 2026-11-25）

- **task_type / governance_phase**：`CODE_CHANGE` / `VALIDATION`
- **实际交付**：
  1. 新增 [`AiQueueAnchorsExtension.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/AiQueueAnchorsExtension.ts) 并注册于 [`extensions/index.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/index.ts)：使用 `Decoration.inline` 追踪排队选区锚点，随编辑字符级自动映射、不改文档模型、不产脏态、不污染 DOCX。
  2. 新增 [`edEditQueue.ts`](file:///Users/imatstarbucks/binder/src/services/edEditQueue.ts)：按 `docPath` 隔离队列（上限 `EDIT_QUEUE_MAX = 10`、指令 ≤ 500 字），实时解析每条锚点覆盖的真实 `blockId` 与最新文本摘录，支持点击聚焦回跳（`focusQueueAnchor`），并在提交时按文档位置**自底向上**排序生成批次指令（`buildEditQueuePrompt`）。
  3. 新增 [`EditQueueBar.tsx`](file:///Users/imatstarbucks/binder/src/components/ag/EditQueueBar.tsx)，接入 [`Composer.tsx`](file:///Users/imatstarbucks/binder/src/components/ag/Composer.tsx)（经 `startTurn` 走标准 `AgentTurn` + `PendingDiff`/`DiffCard` 裁决）、[`Editor.tsx`](file:///Users/imatstarbucks/binder/src/components/ed/Editor.tsx)（选区右键「加入排队修改」）、[`styles.css`](file:///Users/imatstarbucks/binder/src/styles.css) 与 [`GENOFFICE-NOTICE`](file:///Users/imatstarbucks/binder/src/components/prv/GENOFFICE-NOTICE)。
- **自动化验证证据**：
  - `npx vitest run src/services/edOperations.test.ts src/components/ed/extensions/EditorExtensions.test.ts src/components/ag/AgentUI.test.tsx`：**161/161 passed**（45 + 41 + 75，含 Wave 2b 锚点漂移、删除失效 `stale` 识别、自底向上 `blockId` 排序及 10 条上限拦截）
  - TypeScript 检查：Wave 2b 全部文件 **0 errors**（工作树既有未提交 `__green_probe.test.tsx` 与 `agRuntime.test.ts` 报错属外部并行改动）
  - `npm run test:plan`：**passed**；`npm run governance:generate`：**passed**（507 `@GOV` 块，1,460 测试用例）
  - `governance:audit`：Wave 2b 全部改动文件 **0 findings**，`product_capability: passed`；全仓失败项仅余工作树既有未提交的 4 条 XLSX 规则与 `__green_probe.test.tsx`（`TEST_FILE_BUDGET_EXCEEDED`）。
- **未验证项（`unresolved_items`）**：
  - 真实桌面端窗口选区右键入队 → 多处修改 → 点击「一次提交」→ 真实模型生成多块 `DiffCard` 裁决尚未实机验证。
