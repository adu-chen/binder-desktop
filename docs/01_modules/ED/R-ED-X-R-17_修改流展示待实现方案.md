---
文档编号：ED-X-R-17
文档状态：R
负责模块：ED
文档职责：Binder 修改流展示（Streaming Edit Reveal）下一版本待实现需求、技术方案与源码盲区修正基线
上游约束：A-CORE-C-P-01、A-CORE-C-T-01、A-CORE-C-D-01、A-ED-M-D-01、A-ED-M-T-01、A-DE-M-T-01、A-SYS-C-T-02
直接承接：下一版本 G1 需求增补、G2 技术设计与状态机（SM-ED-REVEAL）、G3 开发计划及 M1–M3 垂直切片实施
使用边界：本文为下一版本重点优化项的待实现方案与工程基线（状态 R），不直接注册 RULE/REQ/TERM，不替代既有 A 类权威文档；正式启动代码实现前须先经 G1/G2 门禁回写对应 A 类设计文档与状态机
变更要求：当需求范围、宿主接入顺序、Pagination 契约或 REQ-CORE-010 新建文档边界发生变化时同步更新本文
---

# Binder 修改流展示（Streaming Edit Reveal）待实现方案

> **版本定位**：下一版本重点体验优化项（Backlog P0 / 拟定分期 M1–M3）。  
> **适用读者**：产品负责人、ED / DE / AG 模块开发与评审 Agent。  
> **核心定调**：**`LogicalState` 瞬时原子落定 + `DisplayState` 流式显影幕布**——在不破坏三态单向数据流（`A-CORE-C-T-01`）、Undo 历史栈、乐观锁与后端 `PreviewAck` 检查点的前提下，将 AI 文档修改从“整块瞬移”升级为“原位逐元素动态生长”。

---

## §1 背景与已冻结的立项基线

### 1.1 问题现状
当前 Binder 在 `DE-DIFF` / `ED-EDIT` 链路中，当 `PendingDiff` 或 `ProposalBatch` 到达活跃编辑器（`src/components/ed/Editor.tsx`、`PlainTextEditor.tsx`、`HtmlCanvasEditor.tsx`）时，会将全部变更一次性写入编辑模型并瞬时点亮 `GreenReview`（绿色审阅层）。在多处修改或整篇新建文档场景下，用户会感受到明显的画面跳变与视觉割裂，难以直观建立“AI 改了哪里、正在怎么改、最终改成了什么”的空间因果感。

### 1.2 已确认的 M1 落地基线（评审收口）

| 决策维度 | 冻结基线 | 决策依据 |
|---|---|---|
| **M1 覆盖宿主** | **仅覆盖 TipTap（`rich_doc`：BDocx + Markdown）** | TipTap 已具备完整的 `blockId` 锚与 `GreenReview` 装饰体系，体验收益最高；CodeMirror 尚缺行级 `GreenReview`，Sheet/PPTX 当前为 `isolated_overlay`，均纳入 M2 推进，避免 M1 范围膨胀。 |
| **默认开关与时长上限** | **标准模式默认开启**；已有文件多处修改总时长硬封顶 **3.5s**，新建文档首屏精细显影且封顶 **4.5s** | 兼顾视觉生长感与高频办公效率；同步提供 **标准 / 极速（1.2s）/ 关闭** 三档偏好、`Esc`/按钮一键跳过，以及系统 `prefers-reduced-motion` 自动降级。 |
| **新建文档规则边界** | **M1/M2 不修改 `REQ-CORE-010`** | 维持 `CreateDocumentBundle` 确认前冻结 `initialContent` 的既有契约；通过初始内容前端逐块演进 + 复杂 `.docx` 多轮 `ude_batch` 队列热追加实现“准真流式”。端到端边吐 token 边写画布留待 M3 评估是否修订规则。 |

---

## §2 完整功能需求描述（面向 G1 增补）

### 2.1 核心目标
在主编辑区内将 AI 的文档修改与新建过程升级为**原位逐元素动态显影**，实现以下产品目标：
1. **过程可感知**：清晰呈现修改位置、改写过渡与内容生长方向，消除整块瞬移带来的阅读迷失。
2. **控制权归用户**：总时长严格封顶，随时可一键跳过；用户手动滚动或开始编辑时立即让权，绝不抢占视口与输入焦点。
3. **审阅态无缝衔接**：每处修改显影结束立即交由现有 `GreenReview` 与 `DiffCard` 裁决机制接管（支持单卡接受/拒绝、全部应用/回滚、保存即接受）。

### 2.2 两大核心场景

#### 场景一：已有文件的原位修改流（In-Place Edit Stream）
1. **单处修改**：
   - 编辑区平滑滚动，将目标 `Block` 定位至视口舒适区并点亮聚焦框；
   - 若为内容替换，旧内容先以脱离文档流的轻微淡出/删除线过渡（约 180ms），随后新内容在原位按元素类型流式展开；
   - 展开完成瞬间移除显影装饰，无缝过渡为现有的 `GreenReview` 绿色待审阅态。
2. **多处修改（焦点接力）**：
   - 当同一次 `AgentTurn` 返回多处修改（包括 `ProposalBatch` 多张 `DiffCard`、单张 `ude_batch`/`block_ops`/`table_ops` 含多个目标 `Block`、或 `replace_document` 变更多个段落）时，不再所有位置同时跳出；
   - 系统按**文档真实视觉位置自上而下**排序组成演进队列，依次执行：`平滑定位第 i 处并点亮聚焦框 → 原位流式显影 → 转为 GreenReview → 焦点自动接力至第 i+1 处`，直至全部落定；
   - 当修改点超过 6 处时，自动切入交错流水线节奏并合并近距视口滚动，保证总时长仍不超过上限。

#### 场景二：新建文件的流式创建（Live Creation Stream）
结合 Binder 现有 `CreateDocumentBundle` 与复杂 `.docx` 两段式建档机制，覆盖两条真实子路径：
1. **短文档单次整篇新建（`replace_document` 且 `before === ""`）**：
   - 用户确认 `DecisionRequest` 建档并打开空白文档后，标题、正文段落、列表、表格、代码块按文档逻辑顺序依次在画布中“长”出来，形成连续创作流；
   - 仅对首屏及临近 1–2 屏执行精细逐字/逐行显影，超出视口 2 屏后的尾部内容快速批量落定，避免冗长自动滚屏。
2. **复杂 `.docx` 骨架建档 + 连续多轮补全（准真流式）**：
   - 首轮确认建档后显影 200–500 字精简语义骨架；
   - 紧随其后的多轮 `docx_edit`（`ude_batch` / `block_ops` / `image_ops`）在上一批尚未播完时到达，系统将新增步骤**热追加**至当前演进队列尾部并动态重算剩余时间预算，不中断已播进度、不产生画面闪跳。

### 2.3 分元素类型的流式表现规范

| 元素类型 | 已有文件修改（替换/更新） | 新建 / 新增元素 | 设计意图 | 适用阶段 |
|---|---|---|---|---|
| **文字段落 / 标题** | 聚焦框亮起 → 旧文脱离流删除线淡出（≤180ms）→ 跳过公共前缀，从变化点起按 2–4 字切片显影 + 轻量跟随光标 | 块展开 + 按 2–4 字切片高频打字机显影 + 轻量跟随光标 | 保持阅读连续性，高亮真实改动起点，避免逐单字重绘拖慢性能 | M1 |
| **表格（Table）** | 聚焦框亮起 → 仅发生变更的单元格/行按批次亮起显影 | 先显影表头与行骨架结构，再逐行（大表按 2–3 行批次）自上而下展开并填入内容 | 提前锁定表格轮廓与列宽，避免逐格抖动 | M1 |
| **列表 / 引用 / 代码块** | 容器点亮聚焦框 → 仅变更条目或变更代码行逐条展开 | 容器边框、缩进与代码块底色先显影，内部列表项或代码行再逐条展开 | 先建立结构层级心智，再呈现细节内容 | M1 |
| **图片 / 公式 / 图表等** | 复用异步渲染窗口展示轻量骨架占位，资源或渲染就绪落入文档后平滑淡入（240ms） | 同左 | 避免异步图形/公式渲染阻塞后续文本流 | M1 |
| **纯样式修改（`style_ops`）** | 不做打字机；改为聚焦框 + 300ms 柔和流光扫过（shimmer sweep） | — | 直观区分“改了排版样式”与“改了文字内容” | M1 |
| **删除块（`delete_node`）** | 在原位插入短暂只读删除线过渡条（350ms 淡出收起），不占位留残影 | — | 让用户明确感知某块被删除，而非凭空消失 | M1 |
| **纯文本 / 代码（CodeMirror）** | 仅变更行区间聚焦 + 按行/切片显影，结束后交接行级 `GreenReview` | 按行流式展开 | 适配源码阅读节奏 | M2 |
| **Sheet / PPTX 宿主** | Sheet 按行/区域批次亮起填充（Canvas 覆盖层）；PPTX 按 Shape 批次淡入 | 同左 | 契合电子表格网格与幻灯片画布阅读习惯，避免逐字抖动 | M2 |
| **独立 HTML（HtmlCanvas）** | 经 iframe 探针 `primarySid` 执行节点级聚焦淡入，不触发整页重建闪烁 | 节点批次淡入 | 匹配隔离预览画布机制 | M3 |

### 2.4 交互控制、偏好设置与状态衔接
1. **悬浮进度反馈**：编辑区右上角或顶部居中悬浮轻量状态胶囊（脱离文档排版流，不推动纸张下移），显示动态指示点与当前进度（如 `正在展示修改 2/4`）；若用户手动滚动脱离跟随，文案切换为 `修改展示中 2/4 · 已暂停跟随`。
2. **随时跳过**：
   - 悬浮胶囊内置一键 `跳过` 按钮；
   - 支持 `Esc` 快捷键立即跳过（仅在无 Modal、右键菜单、`InlineAssistPopover` 或 IME 组合输入拦截时消费）；
   - 点击跳过后 0ms 同步停止动画、撤除全部显影装饰并直接落定为全部 `GreenReview`。
3. **偏好设置与无障碍**：
   - 在设置面板（「编辑器偏好」或「Agent 与规则」）新增三档视图偏好：`修改流展示：标准 / 极速 / 关闭`（持久化于 `localStorage`，属纯视图偏好，不写入文档 `DiskState`）；
   - 自动侦测系统无障碍开关 `prefers-reduced-motion: reduce`，命中时默认降级为 `关闭`（同步直通模式），用户显式手动覆盖除外。
4. **审阅态无缝交接**：
   - 单个 `RevealStep` 播完即刻解除该 `Block` 的显影遮罩并点亮 `GreenReview`；
   - 播放期间用户随时可点击右侧 `DiffCard` 的「接受 / 拒绝 / 全部应用 / 全部回滚」或按 `⌘S` 保存，系统立即同步落定对应动画，零阻塞裁决流程。

### 2.5 主流程与模块边界图

```mermaid
flowchart TD
    A["AG / DE: PendingDiff 或 ProposalBatch 到达 deStore"] --> B["ED 宿主 (Editor.tsx): 校验基线与 cohort"]
    B --> C["T=0ms 原子提交 LogicalState<br/>(ProseMirror doc / edStore / v2SessionStore)"]
    C --> D["同步调用 markDraftApplied() + acknowledgePreview()<br/>(放行后端 TaskRun 检查点，保持 1 步 Undo)"]
    D --> E{"RevealPolicy 判定<br/>关闭 / InstantMode / 无障碍降级?"}
    E -- "是" --> Z["直接触发 applyGreenReview()<br/>全量进入绿色审阅态"]
    E -- "否" --> F["构建 RevealPlan<br/>1. replace_document 做块级 LCS Diff<br/>2. 按 doc 真实 pos 自上而下重排<br/>3. 计算自适应总时长预算 (≤3.5s / ≤4.5s)"]
    F --> G["RevealOrchestrator 进入 Playing<br/>通知 Pagination 挂起非必要重排"]
    G --> H["逐 Step 调度 (33-50ms 帧合并)<br/>平滑滚动 → 旧文浮层淡出 → 分元素显影"]
    H --> I{"检测中断信号?"}
    I -- "编辑区 wheel/touchmove" --> J["切入 DetachedScroll<br/>停自动滚屏，动画继续播完"]
    I -- "编辑区输入 / 点击裁决 / ⌘S / Esc / 切Tab" --> K["instantSettle() 0ms 瞬时落定"]
    I -- "新 Diff 到达同文档" --> L["队列热追加 + 压缩剩余预算"]
    I -- "当前 Step 完成" --> M["该 Block 移除显影装饰<br/>→ 增量点亮 GreenReview"]
    J --> M
    L --> H
    M --> N{"队列全部完成?"}
    N -- "否" --> H
    N -- "是" --> K
    K --> O["Settling: 清空显影装饰<br/>解除 Pagination 静默锁并执行一次最终分页校准"]
    O --> Z
```

---

## §3 核心技术方案（面向 G2 设计）

### 3.1 架构铁律：三态单向数据流零侵入

依据 `docs/00_core/A-CORE-C-T-01_三态模型.md`，本方案严格遵守以下四条架构不变式：
1. **单向流不可逆（`X-FORBID-005`）**：流式显影完全位于 `DisplayState`（ProseMirror `DecorationSet` + 悬浮 UI / 脱离流替身层），**严禁**在动画帧中调用 `tr.insertText`、`tr.replaceRangeWith`、`setContent` 等任何修改 `LogicalState` 的接口。
2. **原子提交前置**：`PendingDiff` 到达的 `T=0ms` 即完成真实 `LogicalState` 更新、`deStore.markDraftApplied(...)` 与 `acknowledgePreview(...)`。
   - **Undo 栈保真**：底层永远只有单次原子事务，不会把 `⌘Z` 切碎为半个字；
   - **状态机一致**：`expectedRevision`、`draftAfterContent`（D4 后置编辑检测）、LIFO 回滚守卫、以及“保存即接受”（`BR-CORE-STATE-001`）100% 沿用既有逻辑，零额外分支；
   - **后端零卡顿**：不因前端 3 秒动画阻塞后端下一轮 `AgentTurn` 工具调用。
3. **单一真源交接**：`GreenReview` 与 `StreamingReveal` 共享 `deStore` 派生上下文，对同一 `blockId` 互斥呈现——处于未完成显影队列的 `blockId` 由 `StreamingRevealExtension` 托管，一经抵达 `progress = 1` 或触发 `instantSettle()`，立即交回 `DiffDecorationExtension`（`GreenReview`）。
4. **可测性内建**：编排器内建 `mode: "instant"`（同步直通）与可注入 `Clock` 接口；Vitest/单测默认启用 `instant`，保证既有 `deRuntime` / `edRuntime` / `agRuntime` 测试零改动、零定时器竞态。

---

### 3.2 宿主无关编排内核（`src/diffCore/revealOrchestrator.ts`）

#### 3.2.1 状态机草案（拟定 `SM-ED-REVEAL`，归属 `ED-DECOR`）

| 维度 | 定义 |
|---|---|
| **States** | `Idle`（空闲）、`Playing`（播放且自动跟随视口）、`DetachedScroll`（播放但已解除自动滚屏）、`Settling`（同步收尾并释放锁） |
| **Initial / Terminal** | 初始态 `Idle`；非永久终态，单次周期以 `Settling → Idle` 闭环 |
| **Events** | `ENQUEUE_PLAN`、`TICK(now)`、`STEP_COMPLETE`、`USER_EDITOR_SCROLL`、`USER_EDITOR_INPUT`、`SKIP`、`DIFF_TERMINATED(diffId)`、`TAB_SWITCH_OR_HIDE`、`ALL_DONE` |
| **关键转移** | `Idle --[ENQUEUE_PLAN(instant)]--> Idle`（直通，不挂幕布）<br>`Idle --[ENQUEUE_PLAN(animated)]--> Playing`<br>`Playing --[ENQUEUE_PLAN]--> Playing`（热追加并重算预算）<br>`Playing --[USER_EDITOR_SCROLL]--> DetachedScroll`<br>`Playing / DetachedScroll --[USER_EDITOR_INPUT / SKIP / TAB_SWITCH_OR_HIDE / ALL_DONE]--> Settling`<br>`Playing / DetachedScroll --[DIFF_TERMINATED(diffId)]--> Playing/DetachedScroll/Settling`（立即落定该卡对应步骤，若队列空则进 `Settling`）<br>`Settling --[SETTLED]--> Idle` |
| **Forbidden Transitions** | 禁止在 `DetachedScroll` 下重新抢占滚动条回到 `Playing`；禁止任何状态向 `LogicalState` 发起写操作 |

#### 3.2.2 核心数据结构草案

```ts
export type RevealMode = "standard" | "fast" | "off" | "instant";

export type RevealElementKind =
  | "text_block"       // paragraph / heading
  | "table"            // table (逐行骨架→展开)
  | "list_container"   // bulletList / orderedList / blockquote / codeBlock
  | "media_visual"     // image / math / chart / embeddedComponent
  | "style_only"       // style_ops 纯样式扫光
  | "deleted_ghost";   // delete_node 原位删除线淡出

export interface RevealStep {
  stepId: string;
  diffId: string;
  relPath: string;
  blockId: string;
  /** 入队时采样的真实文档顺序位置，用于严格自上而下排序 */
  docPos: number;
  kind: RevealElementKind;
  operation: "replace" | "insert" | "style" | "delete";
  /** 替换/删除时的旧文本（用于脱离流 Overlay Ghost 淡出，以及公共前缀比对） */
  beforeText?: string;
  /** 新文本总字符数或子项数（用于切片进度与权重计算） */
  unitCount: number;
  /** 局部改写时跳过的公共前缀长度（直接从变化处起笔显影） */
  commonPrefixLen: number;
  /** 是否处于新建文档首屏优先窗口内 */
  inViewportPriorityWindow: boolean;
  /** 预算分配结果（ms） */
  scrollBudgetMs: number;
  oldFadeBudgetMs: number;
  revealBudgetMs: number;
  /** 动态运行时状态 */
  phase: "queued" | "old_fade" | "revealing" | "done";
  progress: number; // 0..1
}

export interface RevealPlan {
  planId: string;
  relPath: string;
  scenario: "in_place_edit" | "live_creation";
  steps: RevealStep[];
  maxTotalMs: number;
}
```

#### 3.2.3 入队构建的 4 个关键纯函数
1. **整篇 Diff 增量提取（破解 `replace_document` 整篇重演）**：
   - 当 `patchKind === "replace_document"` 且 `before` 非空时，在 `T=0ms` 写入前抽取旧文档块列表，写入后抽取新文档块列表，执行轻量块级 LCS 比对；仅将新增/修改的块生成 `RevealStep`，未变动块直接忽略。
2. **局部改写公共前缀裁剪**：
   - 对 `operation === "replace"` 的文本块，计算 `beforeText` 与新文本的公共前缀长度 `commonPrefixLen`（按词/标点边界回退，避免从半个词中间起笔），直接从变化起点开始显影，让用户一眼看出真实改动位置。
3. **自上而下严格重排（破解 `EditQueue` 自底向上顺序）**：
   - `src/services/edEditQueue.ts` 提交指令是自底向上排列的，`ude_batch` 内部也不保证阅读顺序。所有 `RevealStep` 入队前统一按当前 ProseMirror `doc` 中查得的真实 `docPos` 升序排列。
4. **自适应总时长封顶预算算法**：
   - 上限常量：
     - `in_place_edit`：标准 `3500ms` / 极速 `1200ms`；
     - `live_creation`：标准 `4500ms` / 极速 `1500ms`。
   - 单步权重 $w_i = \text{baseWeight}(\text{kind}) + \log_2(1 + \text{unitCount}_i)$；
   - 单步预算：
     $$\text{stepBudget}_i = \text{clamp}\!\left(w_i \cdot \frac{\min(N \cdot 900,\; \text{maxTotalMs})}{\sum w},\; 160\text{ms},\; 1100\text{ms}\right)$$
   - **多处修改流水线交错（$N > 6$）**：第 $k$ 步进展到 60% 时即启动第 $k+1$ 步，且相邻步若已同在当前视口舒适区内则跳过冗余滚屏，避免镜头高频晃动；
   - **新建长文档首屏优先**：累计预估高度超出 2 倍视口高度后的尾部步骤，自动标记 `inViewportPriorityWindow = false`，统一以极短淡入批次（≤150ms）落定。

---

### 3.3 TipTap（`rich_doc`）渲染层实现

#### 3.3.1 独立扩展：`src/components/ed/extensions/StreamingRevealExtension.ts`
与 `src/components/ed/extensions/DiffDecorationExtension.ts` 同级挂载，使用独立 `PluginKey("streamingReveal")`，由 `RevealOrchestrator` 以 **33–50ms 帧合并节流**派发元数据事务（强制 `.setMeta("addToHistory", false)`）。

#### 3.3.2 与 `GreenReview` 的互斥交接
修改 `src/components/ed/richDocDiffAdapter.ts`（`L59-L119`）中的 `buildRichDocGreenReviewMap`：
- 新增可选参数 `activeRevealBlockIds?: ReadonlySet<string>`；
- 仍在显影中的 `blockId` 暂不写入 `GreenReview` 映射，避免绿底与聚焦框叠加冲突；
- 每当一个 `RevealStep` 抵达 `phase === "done"`，立刻从集合中移除该 `blockId` 并增量调用 `applyGreenReview(...)`，叠加 180ms 背景色 CSS 过渡实现丝滑交接。

#### 3.3.3 分元素渲染策略矩阵（修正后版本）

| 元素 / 场景 | 隐藏未出场部分的方式 | 显影期视觉效果 | 结束态 |
|---|---|---|---|
| **段内打字机（已有替换 & 当前出场段）** | `Decoration.inline` 加 `sr-char-hidden`（`visibility: hidden`，**0-Reflow**） | 按 2–4 字步进移动边界 + 前沿 `Decoration.widget` 轻量脉冲光标 + `Decoration.node` 聚焦框 | 移除全部 `sr-*` → `GreenReview` |
| **已有段落旧文过渡** | **脱离流 Overlay Ghost**（在 `.editor-paper` 定位层叠旧文删除线，**0px 文档流占位**） | 180ms 淡出（`opacity: 1 → 0`），期间新文先 `opacity: 0`，淡出后立刻切入切片显影 | 卸载 Ghost 元素 |
| **新建块 / 新插表格（Markdown 流式视图）** | 未出场块与未出场 `<tr>` 使用 **`display: none`** 折叠高度 | 轮到时解除折叠，块容器/表头骨架先落位，随后文本或数据行逐行生长 | 全部展开 → `GreenReview` |
| **新建块 / 新插表格（BDocx 分页视图）** | 未出场块与未出场 `<tr>` 使用 **`display: none`** 折叠 + **`Pagination` 静默锁与按页阈值放行**（详见 §4 盲区 1/2） | 局部插入/表格展开期间锁分页，结束一次校准；新建多页逼近末页底边时按页增量放行长出新纸 | 解除锁 + 一次性精确重分页 → `GreenReview` |
| **列表 / 引用 / 代码块** | 容器先解除隐藏显示左边框/缩进/底色，未出场 `listItem` 或代码行先隐藏 | 按条目或按行依次显影展开 | 交接 `GreenReview` |
| **图片 / 公式 / 图表** | 复用 `Editor.tsx` 既有 `pendingVisualRenderKeysRef` 异步窗口，在插槽挂 `sr-media-skeleton` 骨架 | 渲染就绪写入后执行 240ms `opacity + scale(0.985→1)` 平滑淡入 | 交接 `GreenReview` |
| **纯样式修改（`style_ops`）** | 不隐藏正文 | `Decoration.node` 挂 `sr-style-shimmer`（300ms 柔和扫光） | 交接 `GreenReview` |
| **删除块（`delete_node`）** | 块已在 `doc` 移除 | 原位 `Decoration.widget` 展示单行/折叠旧文删除线，350ms 淡出高度收起 | 卸载 widget |

---

## §4 全量盲区盘点、风险评估与解决方案（工程防雷核心）

本节汇总**对照 Binder 真实源码发现的 4 个深度工程盲区**以及**需求层 6 项风险的硬约束收口**，所有 M1 实现必须逐条满足。

### 4.1 源码实查发现的 4 个架构盲区与修正方案

#### 盲区 A：`visibility: hidden` 在新建块/表格生长及旧文删除线叠加时的体感与分页失真
- **源码事实**：
  - 若新建块或 8 行新表格在 `T=0ms` 就以 `visibility: hidden` 占满高度，用户会先看到大片空白空气，再凭空亮字，丧失“逐行长出”的生长感；
  - 若在替换块上方插入文档流内 `Decoration.widget` 显示旧文删除线，下方同时保留新文占位，会瞬间撑出“旧+新”双倍高度推乱分页；
  - 在 BDocx 分页模式下，`src/components/ed/extensions/Pagination.ts`（`L595-L610`）的纸张底板（`.rm-page-backdrop`）数量由 `plan.pages` 决定，且单页高度校准上限硬锁为 `page.height * 1.18`（`L603`）。若新建 3 页 BDocx 时全程锁死分页并用 `display: none` 展开，超过第 1 页底边后文字会直接溢出白纸长到灰色画布背景上。
- **确定方案**：
  1. **段内打字机**继续用 `visibility: hidden`（保证块内每帧 0-Reflow）；
  2. **旧文删除线过渡**彻底移出文档流，改用绝对定位覆盖层 **Overlay Ghost**（0px 额外高度占位）；
  3. **新建块与表格行**采用 `display: none` 真实折叠高度保留生长感；
  4. **BDocx 多页新建防溢出**：当展开块底边逼近当前最后一张 `.rm-page-backdrop` 底边（阈值 ≤ 40px）时，向 `Pagination` 放行一次增量分页测量长出下一页纸（4.5s 全程最多触发 1–2 次分页，既保留纸张随内容生长感，又彻底杜绝内容溢出灰底）。

#### 盲区 B：`Pagination.ts` 的 `view.update()` 强制同步重排与跨页表头克隆污染
- **源码事实**：
  - 回查 `src/components/ed/extensions/Pagination.ts`（`L2154-L2177`），`Pagination` 插件的 `view.update()` 顶部没有任何早退守卫。即使 `streamingReveal` 步进事务 `docChanged === false` 且 `measureRevision` 未变，每 33–50ms 仍会无条件调用第 2173 行的 `syncPageBackdropsToRealGaps()`，遍历所有分页缝调用 `getBoundingClientRect()`，诱发高频 Forced Synchronous Layout；
  - 回查 `src/components/ed/extensions/Pagination.ts`（`L391-L415`）的 `renderTablePageGap`，跨页表格会直接 `original.cloneNode(true)` 克隆表头并挂上 `ed-table-page-repeat`。如果表头当时正挂着流式隐藏类，续页重复表头会把隐藏类一起克隆走；同时若数据行被折叠，`ed-table-page-seam` 分页缝会悬空顶在表头正下方。
- **确定方案**：
  1. **`Pagination.ts` `update()` 顶部增加早退守卫**：当 `view.state.doc === previousState.doc && st === previous` 时立即 `return`，零开销放行纯视觉装饰步进事务；
  2. **引入 `revealSuspended` 分页静默锁**：流式播放期间经 `setMeta(paginationKey, { revealSuspended: true })` 挂起常规 `scheduleMeasure` 并暂缓为演进中的表格生成 `table-row` 跨页断点；`Settling` 退出时解除锁，若期间累积了文档变更则立即执行一次 `scheduleMeasure(view, 0)` 精确校准；
  3. **克隆表头防御性清洗**：在 `renderTablePageGap`（`src/components/ed/extensions/Pagination.ts` `L409-L412`）剥离 `data-block-id` / `contenteditable` 的同一处，同步移除所有 `sr-*` 类名与 `data-sr-*` 属性，根绝克隆污染。

#### 盲区 C：`uiInteractionLock.ts` 全局锁粒度过粗会误伤编辑区外合法操作
- **源码事实**：
  - `src/services/uiInteractionLock.ts`（`L29-L36`）面向 `Agent UI Bridge` 反“幽灵操控”，监听挂在全局 `window` 上。若直接复用它来打断修改流，用户在右侧 `AgentPanel` 聊天框输入追问、或在左侧文件树浏览目录时，都会把主编辑区正在播放的修改流瞬间掐断。
- **确定方案**：
  - **不复用 `uiInteractionLock.ts` 的全局锁**，新建编辑区局部交互守卫（绑定于当前编辑器 `.editor-paper` 容器与 `view.dom`），执行四级精准分流：

| 交互来源 | 触发事件 | 系统行为 |
|---|---|---|
| **编辑区内部主动滚动** | `.editor-paper` 上 `wheel` / `touchmove` / 滚动条 `pointerdown`（排除程序平滑滚动保护窗口） | 切入 `DetachedScroll`（仅停止自动跟随滚屏，原位动画继续播完） |
| **编辑区内部编辑/落光标** | `view.dom` 上 `beforeinput` / `compositionstart` / 正文 `mousedown` / 非修饰键 `keydown` / 真实 `tr.docChanged` | 立即 `instantSettle()`（0ms 落定全部剩余步骤，把控制权交还用户） |
| **裁决 / 保存 / 显式跳过 / 切走** | 点击 `DiffCard` Accept/Reject、`⌘S` 保存、切换 Tab、`document.hidden`、点击“跳过”或无顶层浮层拦截时按 `Esc` | 立即 `instantSettle()` |
| **编辑区外部操作** | 右侧 `AgentPanel` 打字或滚动、左侧文件树浏览（未切换当前 Tab） | **完全不打断**修改流播放 |

#### 盲区 D：`edLocate.ts` 中 `replace_block` 隐式强抢焦点
- **源码事实**：
  - `src/services/edLocate.ts`（`L467-L469`）在执行 `replace_block` 时调用了 `ed.chain().focus().insertContentAt(...)`，当用户光标停留在右侧聊天框时，AI 返回块替换会把焦点硬拽进编辑区，既打断打字又会干扰编辑区局部交互判定。
- **确定方案**：
  - AI 草稿自动预览调用路径禁止隐式 `.focus()`，改为不抢焦点的受控事务（与 `ude_batch` / `block_ops` 保持一致）；焦点接力平滑滚动仅操作 `.editor-paper` 的 `scrollTop`，绝不抢夺键盘焦点。

---

### 4.2 原需求 6 项核心担忧的硬约束收口表

| 担忧项 | 收口后的工程硬约束 |
|---|---|
| **1. 效率与体验平衡** | 总时长硬封顶（已有修改 ≤3.5s，新建 ≤4.5s）；$N>6$ 交错流水线；新建文档超 2 屏后快速批量落定；悬浮胶囊 + `Esc` 一键跳过；设置提供 标准 / 极速（1.2s）/ 关闭 三档。 |
| **2. 并发编辑与视口抢占** | 采用编辑区局部四级分流守卫 + 程序滚屏保护窗口（对齐 `PAGINATION_VIEWPORT_CORRECTION_EVENT` 机制），手动滚屏只停跟随，正文输入/裁决/保存 0ms 瞬时落定。 |
| **3. 撤销栈污染与状态机一致** | **零中间帧写入 `LogicalState`**。底层始终保持单次原子事务，Undo 栈、`expectedRevision`、`draftAfterContent`、LIFO 守卫与 `PreviewAck` 零改动。 |
| **4. 跨宿主复杂度与渲染性能** | 33–50ms 帧合并节流 + 段内 0-Reflow + `Pagination.ts` `update()` 早退与静默锁；分 M1（TipTap）→ M2（CodeMirror/Sheet/PPTX）→ M3（HtmlCanvas/真流式）渐进落地。 |
| **5. 后端等待期的心理落差** | M1 定位前端演进层，结合复杂 `.docx` 两段式多轮队列热追加；同时在 M2 补齐“等待模型推理期对已知目标块（如选区/`EditQueue` 锚点）挂呼吸占位态”，把 3–6s 干等期衔接进修改流。 |
| **6. 自动化测试与回归稳定** | 编排器内建 `mode: "instant"`（测试环境默认同步直通）+ 可注入虚拟时钟 `Clock`；既有 Diff 测试 100% 零改动，新增状态机转移矩阵纯同步单测。 |

---

## §5 分期实施路线图、涉及文件与验收方案（面向 G3/G4）

### 5.1 垂直切片路线图

#### M1：TipTap（`rich_doc`：BDocx + Markdown）完整闭环【下一版本 P0】
- **Slice 1 · 编排内核与状态机**
  - 新建 `src/diffCore/revealTypes.ts`、`src/diffCore/revealPlanner.ts`（LCS 增量提取、公共前缀裁剪、自上而下 `docPos` 重排、自适应时长预算）、`src/diffCore/revealOrchestrator.ts`（`SM-ED-REVEAL` 状态机、`Instant Mode`、热追加队列、虚拟时钟）；
  - 新建纯逻辑单测 `src/diffCore/revealOrchestrator.test.ts`（覆盖状态转移矩阵、禁用转移、LCS、自底向上重排、预算封顶、交错调度）。
- **Slice 2 · TipTap 显影扩展与 `Pagination` 协作**
  - 新建 `src/components/ed/extensions/StreamingRevealExtension.ts`（段内切片 `Decoration.inline` + 光标 widget + 容器/表格行骨架类 + 样式扫光 + 删除过渡）；
  - 新建脱离流旧文替身层组件/控制器（Overlay Ghost）；
  - 修改 `src/components/ed/extensions/Pagination.ts`（`update()` 早退守卫、`revealSuspended` 静默锁与按页阈值放行、`renderTablePageGap` 清理 `sr-*` 类）；
  - 修改 `src/components/ed/richDocDiffAdapter.ts`（`buildRichDocGreenReviewMap` 支持 `activeRevealBlockIds` 互斥交接）；
  - 修改 `src/components/ed/Editor.tsx`（在原子提交 `LogicalState` 与 `acknowledgePreview` 后构建并推入 `RevealPlan`；补齐焦点接力平滑滚屏与视觉块异步渲染骨架衔接）。
- **Slice 3 · 交互控制、局部让权与偏好设置**
  - 新建编辑区顶部悬浮进度胶囊组件 `src/components/ed/StreamingRevealBar.tsx`（进度文案 + 一键跳过 + `Esc` 消费守卫）；
  - 新建编辑区局部交互守卫（绑定 `.editor-paper` + `view.dom`，实现四级分流）；
  - 修改 `src/store/edViewPrefsStore.ts` 与 `src/components/settings/SettingsModal.tsx`（新增 `streamingRevealMode: "standard" | "fast" | "off"` 偏好 + `prefers-reduced-motion` 自动降级）；
  - 修改 `src/services/edLocate.ts`（移除 AI 草稿自动预览路径中 `replace_block` 的隐式 `.focus()`）；
  - 修改 `src/styles.css`（新增 `sr-*` 显影样式、聚焦框、脉冲光标、样式扫光、骨架占位与 `GreenReview` 平滑过渡）。
- **Slice 4 · 测试回归与性能标定**
  - 组件/集成测试覆盖：单处修改、多处接力、新建流式生长、复杂 `.docx` 队列热追加、用户滚动进入 `DetachedScroll`、正文输入/接受/拒绝/保存/`Esc` 瞬时落定、右侧聊天框输入不打断、跨页表头无污染；
  - 运行 `npm run test:related`、`npm run test:governance`、`npm run governance:audit` 全绿；
  - 真机（macOS Tauri）手测大文档（≥10 页 BDocx + 跨页表格）帧率与分页校准稳定性。

#### M2：扩展宿主覆盖与等待期体验闭环【后续迭代】
1. **CodeMirror（`PlainTextEditor.tsx`）**：先补齐行级 `GreenReview` `StateField` 装饰，再接入 `RevealOrchestrator` 实现行级/切片流式显影与平滑滚屏；
2. **SheetEditor（`SheetEditor.tsx` + `GridCanvasRenderer.ts`）**：接入变更 `rangeA1` 的 Canvas 覆盖层，实现按行/区域批次亮起填充；
3. **PptxEditor（`PptxEditor.tsx` + `pptxSlideRenderer.tsx`）**：接入变更 `slideId + shapeId` 列表的 Shape 批次淡入；
4. **等待期呼吸占位态**：对已知目标 `blockId`（如选区局部修改、`EditQueue` 队列项）在模型推理等待期点亮温和的“AI 正在撰写”呼吸装饰，返回瞬间无缝衔接入流式显影。

#### M3：独立 HTML 与端到端真流式探索【远期评估】
1. **HtmlCanvasEditor**：基于 iframe 探针 `primarySid` 的节点级淡入与聚焦高亮；
2. **端到端真流式新建评估**：视用户反馈决定是否修订 `REQ-CORE-010`，引入“先确认创建空文件路径 → 打开画布边吐边写 → 落定为 `PendingDiff`”模式。

---

### 5.2 正式立项（进入 G1/G2）时的治理挂载清单

本文当前为 `R` 态待实现提案，不提前向当前 ADUS 注入未实现规则。正式进入下一版本 G1/G2 门禁时，按以下位置挂载即可闭环治理链：
1. **需求层（G1）**：在 `docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md` 增补 `REQ-ED-*`（修改流展示与用户让权要求）；
2. **技术设计与术语层（G2）**：在 `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md` 注册：
   - 拟定 `TERM`：`StreamingEditReveal`（修改流展示）、`RevealPlan`（演进计划）；
   - 拟定 `RULE`：归属 `ED-DECOR` 链的 `DisplayState` 显影不改 `LogicalState`、预算封顶与局部让权规则；
   - 增补 `Pagination.ts` 的 `update()` 早退与 `revealSuspended` 契约；
3. **状态机层（G2）**：在 `docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md` 登记 `SM-ED-REVEAL` 并同步 `A-SYS-M-S-01_状态机总图.md`；
4. **验证层（G4/G5）**：代码落地后补齐 `@GOV` 标注与 `// covers: BR-*` 断言，刷新 `npm run governance:generate` 并通过 `npm run governance:audit`。

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-05 | v1.0 | 初始版本：沉淀需求描述、三态架构方案、4 项源码盲区修正与 6 项风险收口、M1–M3 路线图及治理挂载清单 |
