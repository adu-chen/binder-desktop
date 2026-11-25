---
文档编号：CORE-ISSUE-DOCX-UPGRADE-W3A-PAGINATION-PERF-01
文档状态：A
负责模块：ED
文档职责：Binder DOCX 升级 Wave 3a（分页性能三件套：单段高度不变快路径 + FollowUpChain 震荡熔断 + ProseMirror 万段二分性能补丁 + 中文 IME 测量守卫）的 Issue Trace 与 Scope Lock
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-ED-M-T-01_编辑器技术设计.md、src/components/prv/GENOFFICE-NOTICE
直接承接：DOCX 升级 Wave 3a 实现与性能回归验证（PRV Worker 离线程解析与精简度量字体归 Wave 3b）
使用边界：定义 Wave 3a 问题溯源、11 项 Issue Trace、Scope Lock 与验证计划；confirmation 为 PENDING 时不得修改任何业务代码文件
---

# Issue Trace & Scope Lock — DOCX-UPGRADE-W3A-PAGINATION-PERF-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `DOCX-UPGRADE-W3A-PAGINATION-PERF-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `VALIDATION` |
| `status` | `VALIDATION`（Wave 3a 自动化与本范围治理零违规；全仓 `governance:audit` 仅余工作树既有未提交 XLSX 规则 `OWNER_MISSING`） |
| `scope_mode` | `explicit` |
| `confirmation` | `YES`（2026-11-24 人类回复「确认」） |
| `term_pre_gate` | 通过：仅涉及既有注册概念（`DisplayState`、`EditorDecoration`、`LogicalState`），新增 `FollowUpChain` / `singleInlineEditIndex` / `installProseMirrorPerf` 均属前端排版性能优化内部模块，不引入未注册业务 `term_ref` |

---

## 11 项 Issue Trace（ADU §6）

1. **用户可见症状**：
   - 在长篇 `BDocx`（50+ 页 / 数千段）分页视图中连续打字时，每次行内输入即使未引起段落高度变化，仍会触发整篇文档 DOM 测量与全量分页切片重算。
   - 当段落高度处于页边界临界值时，分页装饰层重排可能触发反复自我调度，目前仅靠硬编码 `retry < 2` 粗粒度兜底，缺少按原因去重的震荡熔断器。
   - ProseMirror 原生 `DecorationSet.forChild` 与 `Fragment.findIndex` 在含数千段节点装饰的长文档上呈 $O(N^2)$ 退化，导致按键响应延迟。
   - 中文 IME 组合输入期间若已有排队的 `requestAnimationFrame` 测量回调触发，仍可能与 `view.composing` 竞态。

2. **入口点**：
   - 新增 [`src/documentLayout/pagination-loop.ts`](file:///Users/imatstarbucks/binder/src/documentLayout/pagination-loop.ts)（移植自 GenOffice Apache-2.0 `pagination-loop.ts`：`FollowUpChain`，`MAX_FOLLOW_UP_PASSES = 6`、`MAX_SAME_REASON = 3`）
   - 新增 [`src/components/ed/extensions/paginationFastPath.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/paginationFastPath.ts)（适配 Binder TipTap `paragraph`/`heading` 的单段行内编辑快路径：`singleInlineEditIndex`、`shouldSkipRepagination`）
   - 新增 [`src/components/ed/extensions/prosemirrorPerf.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/prosemirrorPerf.ts)（移植自 GenOffice Apache-2.0 `prosemirror-perf.ts`：`installProseMirrorPerf` 二分查找优化 + 原生行为一致性测试钩子）
   - 接线 [`src/components/ed/extensions/Pagination.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/Pagination.ts)：安装 `installProseMirrorPerf()`、接入单段高度不变快路径、`FollowUpChain` 熔断器与 `measureAfterLayout` 中的 `view.composing` 守卫。
   - 更新 [`src/components/prv/GENOFFICE-NOTICE`](file:///Users/imatstarbucks/binder/src/components/prv/GENOFFICE-NOTICE)：按 Apache-2.0 许可补充记录本次内化的 3 个纯性能/循环控制子模块。

3. **相关规则**：
   - `BR-ED-DATA-003`（分页呈现层纯视觉投影：不改文档模型、不落盘、不产生脏态）
   - `X-FORBID-005`（经 ED 声明的 ProseMirror Decoration 扩展点叠加，不替换 DOM、不阻挡编辑）

4. **相关链路**：
   - `ED-EDIT` / `ED-DECOR`（分页呈现层性能与稳定性优化，不改变任何文档存储或 IPC 协议）

5. **生产者块**：
   - `src/components/ed/extensions/Pagination.ts`（`BR-ED-DATA-003-*`）
   - 新增三个纯逻辑性能模块（内部辅助，归属 `ED-EDIT` / `BR-ED-DATA-003`）

6. **消费者块**：
   - `src/components/ed/Editor.tsx`（消费 `PaginationExtension`，无接口破坏性变更）

7. **空规则块**：
   - 新增内部辅助函数均不创建绕过 `Pagination.ts` 的独立编辑入口；按 ADU §4 标注 `@GOV` 归属 `BR-ED-DATA-003` 或 `UTIL`。

8. **boundary 假设**：
   - `prosemirrorPerf` 的 `fastForChild` 与 `fastFindIndex` 在所有输入下必须与 ProseMirror 原生实现输出 **100% 语义等价**（含混合 inline + child 装饰回退原生路径）。
   - `paginationFastPath` 仅当单事务仅修改单一顶层普通段落/标题的纯文本（不含图片/公式/分页符/表格、不跨页边界、空段状态未翻转、测量高度差 ≤ `0.5px`）时跳过全量测量；任何不满足条件的情况立即回退完整分页流程。

9. **运行时假设**：
   - 纯前端浏览器/WKWebView 运行时执行，无后端或磁盘副作用，不增加任何第三方 npm 依赖。

10. **不变量风险**：
    - `fastFindIndex` 返回复用对象 `found`（与 ProseMirror 内部 `findIndex` 一致），但在极少数并发/嵌套调用场景应返回新对象 `{ index, offset }` 以彻底避免引用 aliasing 风险。
    - `singleInlineEditIndex` 若误放行块删除/回车拆段/插入图片，会导致分页线错位 → 必须严格检查 `tr.before.childCount === tr.doc.childCount`、`ReplaceStep` 为纯 `isText` 片段且 `openStart === 0 && openEnd === 0`。

11. **验证计划**：
    - 在 `src/components/ed/extensions/PaginationSuite.test.ts` 中新增完整单测：
      1. `FollowUpChain`：正常收敛放行、同原因超过 3 次返回 `repeat`、总轮次达 6 次返回 `cap`、`reset()` 清零。
      2. `paginationFastPath`：单段纯文本编辑命中 `singleInlineEditIndex`、跨段/回车拆段/改属性/插图片返回 `null`、高度变化 ≤ 0.5px 跳过重排、高度变化 > 0.5px 或跨页块触发完整重排。
      3. `prosemirrorPerf`：在 200+ 段落 + 混合节点/行内装饰的真实 ProseMirror `Doc` 上，逐位置对比 `fastFindIndex` vs `withOriginalFindIndex` 与 `fastForChild` vs `withOriginalForChild` 结果 **100% 全等**。
    - 硬门验证：`npx tsc --noEmit`、`npx vitest run src/components/ed/extensions/PaginationSuite.test.ts src/components/ed/EditorCore.test.tsx`、`npm run test:plan`、`npm run governance:generate`、`governance:audit`。

---

## Scope Lock（已确认）

```yaml
task_type: CODE_CHANGE
scope_id: DOCX-UPGRADE-W3A-PAGINATION-PERF-01
confirmation: YES
scope_reason: Wave 3a 聚焦 ED 分页性能三件套（单段高度不变快路径、FollowUpChain 震荡熔断、ProseMirror 二分查找补丁）与 IME 组合输入测量守卫，零新增依赖、不改文档数据模型或后端代码。
allowed_files:
  - src/documentLayout/pagination-loop.ts                 # 新增：FollowUpChain 震荡熔断器（Apache-2.0 源自 GenOffice）
  - src/components/ed/extensions/paginationFastPath.ts    # 新增：单段行内编辑高度不变快路径
  - src/components/ed/extensions/prosemirrorPerf.ts       # 新增：DecorationSet.forChild / Fragment.findIndex 二分优化
  - src/components/ed/extensions/Pagination.ts            # 接线快路径、FollowUpChain、installProseMirrorPerf 与 IME 守卫
  - src/components/ed/extensions/PaginationSuite.test.ts  # 新增 Wave 3a 完整单测与原生等价性断言
  - src/components/prv/GENOFFICE-NOTICE                   # 补充 Apache-2.0 内化清单
  - docs/00_core/A-CORE-C-R-01_ADUS.md                    # 仅由 governance:generate 自动刷新
  - .governance/issues/DOCX-UPGRADE-W3A-PAGINATION-PERF-01.md
  - .governance/active_scope.json                         # 仅在人类 confirmation=YES 后登记工作包
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src-tauri/**                                          # Wave 3a 纯前端分页性能优化，不触碰 Rust 后端
```

---

## Task Runtime Report（Wave 3a · 2026-11-24）

- **task_type / governance_phase**：`CODE_CHANGE` / `VALIDATION`
- **实际交付**：
  1. 新增 [`src/documentLayout/pagination-loop.ts`](file:///Users/imatstarbucks/binder/src/documentLayout/pagination-loop.ts)：`FollowUpChain` 震荡熔断器（`MAX_FOLLOW_UP_PASSES = 6`、同原因最多 3 次，Apache-2.0 源自 GenOffice）。
  2. 新增 [`src/components/ed/extensions/paginationFastPath.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/paginationFastPath.ts)：单段纯文本行内编辑识别 `singleInlineEditIndex` 与高度不变快路径判定 `canSkipSingleBlockRepagination`（容差 `0.5px`，跳过整篇测量与切片）。
  3. 新增 [`src/components/ed/extensions/prosemirrorPerf.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/prosemirrorPerf.ts)：`installProseMirrorPerf` 对 `DecorationSet.prototype.forChild` 与 `Fragment.prototype.findIndex` 启用 $O(\log N)$ 二分查找与 `Float64Array` 偏移缓存，消除长文档按键 $O(N^2)$ 卡顿。
  4. 接线 [`src/components/ed/extensions/Pagination.ts`](file:///Users/imatstarbucks/binder/src/components/ed/extensions/Pagination.ts)：安装 `installProseMirrorPerf()`、接入 `FollowUpChain`、记录顶层块实测高度并启用单段快路径、补齐 `isComposing || view.composing` 双层 IME 守卫；同步更新 [`GENOFFICE-NOTICE`](file:///Users/imatstarbucks/binder/src/components/prv/GENOFFICE-NOTICE)。
- **自动化验证证据**：
  - `npx vitest run src/components/ed/extensions/PaginationSuite.test.ts src/components/ed/EditorCore.test.tsx`：**102/102 passed**（含 `FollowUpChain`、`paginationFastPath`、以及 120 段长文档 `prosemirrorPerf` vs ProseMirror 原生实现 100% 等价性回归）
  - `npx tsc --noEmit`：**passed（0 errors）**
  - `npm run test:plan`：**passed**；`npm run governance:generate`：**passed**（505 `@GOV` 块，1,455 测试用例）
  - `governance:audit`：Wave 3a 全部改动文件 **0 findings**，`test_governance: passed`，`product_capability: passed`；全仓退出码 1 仍仅因工作树既有未提交的 4 条 XLSX 规则。
- **未验证项（`unresolved_items`）**：
  - 真实 WKWebView 中 100 页长文档连续中文 IME 打字帧耗时（P95 < 16ms）需实机压测验收。
