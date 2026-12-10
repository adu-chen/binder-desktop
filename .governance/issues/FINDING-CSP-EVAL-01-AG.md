# Issue Trace: FINDING-CSP-EVAL-01（AG 定位留痕）

- **Finding**: `tests/e2e/FINDINGS.md` → FINDING-CSP-EVAL-01（P1，生产 CSP `eval` 拦截）
- **Owner（本次范围）**: AG（仅定位与留痕；修复交 ED，E2E/CI 交 SYS）
- **Task Type**: `DOC_ONLY`（无代码改动）
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-10 人类裁决「交 ED 组修，AG 只留痕」。
- **状态**: AG 定位完成。

## 1. 结论

生产 CSP 的 `script-src` `eval` 拦截来自 **ED 工具栏的 `FunctionPlotDialog` 在 `open=false` 时仍构建默认函数图预览**，
不是 Agent 侧提前调用，也不是 AgentPanel chunk 内其它依赖。

## 2. 证据

1. 生产 `AgentPanel-*.js` chunk 中唯一的 `new Function` 与唯一的 `eval` 字面量均来自
   `src/services/edFunctionPlot.ts:47` 的 `compile()`；
2. `src/components/ed/FunctionPlotDialog.tsx:191` 的
   `const preview = useMemo(() => buildSvgFromFunctionPlotSpec(...))` 位于 `if (!open) return null`
   **之前**，hooks 规则使其在 `open=false` 时也执行；
3. `src/components/ed/EditorToolbar.tsx:6773` 无条件挂载 `<FunctionPlotDialog open={showFunctionPlot} …/>`，
   `showFunctionPlot` 初始 `false`；
4. 默认 spec `expressions: "x^2 - 4"` → `buildFunctionPlotSvg` → `compile` → `new Function`；
5. 与 FINDING 现象一致：仅 HTML/MD/TXT 等可编辑格式挂载 EditorToolbar（只读预览不挂载），每次打开 2 条记录。

## 3. 修复建议（ED）

在 `FunctionPlotDialog` 的 preview `useMemo` 内先 `if (!open) return {};` 并把 `open` 加入依赖；
不放开生产 CSP、不改 Agent 代码，对话框打开时行为不变。

## 4. 交接

- **ED**：实施上述修复并跑 ED 相关测试；
- **SYS**：重跑 `tests/e2e/tools/check_format_csp.mjs`，按 FINDING 退出条件补
  `specs/formats-open.e2e.mjs` 与 runner/CI，并在模块 Issue/triage 回填 `0 failures`；
- **AG**：无代码改动；定位结论已同时追加到 `tests/e2e/FINDINGS.md`（该文档归 E2E/QA 组入库）。
