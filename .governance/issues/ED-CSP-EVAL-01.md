---
文档编号：ED-CSP-EVAL-01
文档状态：A
负责模块：ED
文档职责：Issue Trace —— 修复 FINDING-CSP-EVAL-01：函数图像对话框关闭态提前执行 `new Function`，并移除 edFunctionPlot 的 eval 构造
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01、tests/e2e/FINDINGS.md（FINDING-CSP-EVAL-01）
直接承接：2026-12-10 人类确认认领 FINDING-CSP-EVAL-01
使用边界：只改 ED 函数图像对话框/编译器和既有 ED 测试；不放宽生产 CSP；不改 AG/SYS/commandRegistry/ui/shell/src-tauri
变更要求：仅改 Scope allowed_files；断言并入既有 it()，不新增测试文件/用例
---

# Issue Trace — ED-CSP-EVAL-01

## 1. 用户可见症状

打开 HTML/Markdown/纯文本等可编辑宿主时，生产 CSP 记录 2 条 `script-src blocked eval`（`AgentPanel-*.js:34`）；函数图像功能在严格 CSP 下不可用，存在静默降级风险。

## 2. 入口点

- `src/components/ed/FunctionPlotDialog.tsx`：`preview` 的 `useMemo` 在 `if (!open) return null` 之前执行。
- `src/components/ed/Editor.tsx:5280` 与 `src/components/ed/EditorToolbar.tsx:6773` 各挂载一个 `FunctionPlotDialog`，关闭态仍各执行一次预览。
- `src/services/edFunctionPlot.ts:47`：`compile()` 使用 `new Function("x", body)`。

## 3. 相关规则

- `BR-ED-DATA-003`（函数图像/视觉对象数据与渲染）
- `BR-ED-DATA-001`（只读/编辑边界）
- 生产 CSP 约束（不放宽 `script-src 'unsafe-eval'`）
- 未新增规则；无 RULE_MISSING。

## 4. 相关链路

`ED-EDIT`（函数图像插入/二次编辑与工具栏上下文）。

## 5. 生产者块

- `UTIL-ED-ED-EDIT-399`（`buildFunctionPlotSvg`）
- `UTIL-ED-ED-EDIT-346`（`buildSvgFromFunctionPlotSpec`）
- `BR-ED-DATA-003-RB-ED-ED-EDIT-364`（FunctionPlotDialog）

## 6. 消费者块

- `FunctionPlotDialog` 预览/提交、`EditorToolbar` 动态函数图像工具栏、`edUdeBridge` 视觉操作预渲染、`docxUde` 块操作。

## 7. 路径上的空规则块

- 无新增 `rules: []` 块；不新增导出符号，无需 governance:generate。

## 8. boundary 假设

- 函数表达式编译只接受数字/变量 x/常量/白名单数学函数，不执行任意代码 → 成立。
- 对话框关闭态不计算预览，不改变打开态的输入/提交 boundary → 成立。

## 9. 运行时假设

- 生产 CSP 禁止 `eval`/`new Function`；安全解析器使用纯 JS 递归下降，不触发 CSP。
- 两个 `FunctionPlotDialog` 实例关闭时均不再调用 `buildFunctionPlotSvg`，消除 2 条记录。

## 10. 疑似不变量破坏

- 若安全解析器不支持隐式乘法/优先级/函数调用 → 既有 `sin(x)`、`x^2`、`2x` 等行为回退；用既有测试 + 新增表达式矩阵守卫。
- 若 `preview` 在关闭态仍为 null 导致类型错误 → 使用显式 `{svg?,error?}` 类型并保留 `submit` 空值守卫。
- 若以关闭 CSP 或放宽配置“修复” → 禁止。

## 11. 验证计划

- `npx tsc --noEmit`
- `npx vitest run src/services/edProjection.test.ts src/components/ed/EditorControls.test.tsx`
- `rg "new Function|eval\\(" src/services/edFunctionPlot.ts` 0 命中
- `npm run test:governance`、`npm run governance:audit`
- `check_format_csp.mjs` 需真实 macOS E2E app；本单在代码层消除根因并提供单测，E2E 复跑由 QA/真实环境执行。

## 验证结果（2026-12-10）

- `npx tsc --noEmit`：exit 0。
- 函数图像相关测试：`edProjection.test.ts` 12/12、`EditorControls.test.tsx` 107/107（含关闭态不调用编译器、CSP-safe 编译回归）。
- E2E 实机验证：用 `--features e2e-harness` 重建 `.app` 后执行
  `check_format_csp.mjs`，9 类格式全部 `csp=0 errors=0 rejections=0`，`failures: 0`。
- 构建产物：`dist/assets/AgentPanel-*.js` 的 `new Function` 计数为 0。
- `governance:audit` 当前仅被并行 GW 组在飞文件（cloud/dev-gateway、ent/gateway 等）阻断，与本单无关。
