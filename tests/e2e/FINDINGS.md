# E2E 发现记录

## FINDING-CSP-EVAL-01 — 打开可编辑文本格式后出现生产 CSP `eval` 拦截

- **日期**：2026-12-10
- **严重度**：P1（生产 CSP 违规；可能造成编辑器/Agent 侧功能静默降级）
- **状态**：RESOLVED（ED-CSP-EVAL-01，2026-12-10）
- **发现来源**：E2E-06 多格式打开诊断（尚未加入正式 runner/CI）

### 复现

```bash
BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
  node tests/e2e/tools/check_format_csp.mjs
```

工具启动真实 E2E `.app`、打开语料 workspace，逐个打开 9 类文件，每次 `clearProbe` 后读取
`securitypolicyviolation` / `error` / `unhandledrejection`。修复前退出码 1；ED-CSP-EVAL-01 修复后退出码 0。

### 观察结果

| 格式 | host 挂载 | CSP | errors/rejections |
|---|---|---|---|
| standard.docx | `docx-preview` | 0 | 0 |
| standard.pptx | `pptx-preview` | 0 | 0 |
| standard.xlsx | `sheet-readonly-preview` | 0 | 0 |
| minimal.pdf | `iframe.prv-frame` | 0 | 0 |
| image.png | `img` | 0 | 0 |
| standard.epub | host 挂载 | 0 | 0 |
| self-contained.html | `iframe.ed-html-stage-iframe` | **2** | 0 |
| mermaid-latex-code.md | `.ProseMirror` | **2** | 0 |
| large.txt | `.cm-content` | **2** | 0 |

CSP 记录：

```json
{
  "violatedDirective": "script-src",
  "effectiveDirective": "script-src",
  "blockedURI": "eval",
  "sourceFile": "tauri://localhost/assets/AgentPanel-BQuYXWVC.js",
  "lineNumber": 34
}
```

### 已排除

- 不是测试探针自身：`e2eProbe` 不调用 eval；关闭文件/工具后探针数组清空。
- 不是外部 URL/资源：`img-src`/`connect-src`/`frame-src` 无相关拦截，只有 `script-src eval`。
- 只读格式（docx/pptx/xlsx/pdf/png/epub）与 HTML 画布均 0；HTML/MD/TXT 三类**可编辑文本宿主**
  每次打开触发 2 条相同记录，重复打开可稳定复现。

### 初步定位线索

- Vite 生产 chunk 中 `new Function` 出现在函数图像模块
  `src/services/edFunctionPlot.ts`（`compile()`，用于函数绘图表达式）。
- CSP 记录归属 `AgentPanel-*.js` chunk，需由 AG/SYS 结合 source map/调用栈确认是
  `edFunctionPlot` 被工具栏/Agent 预览提前调用，还是同 chunk 内其他依赖使用 eval。
- **不得**通过放宽生产 CSP（`script-src 'unsafe-eval'`）解决；应改为安全解析/采样或延迟执行。

### 修复结果（2026-12-10）

- ED 认领 `ED-CSP-EVAL-01`：`FunctionPlotDialog` 关闭态不再提前计算预览；
  `edFunctionPlot.ts` 的 `new Function` 替换为纯 JS 递归下降求值器，未放宽 CSP。
- 重建 E2E `.app` 后复跑 `check_format_csp.mjs`：9 类格式 `failures=0`，
  每类 `csp=0 errors=0 rejections=0`。
- 正式 `specs/formats-open.e2e.mjs` 已加入 runner：12/12 检查通过，含 9 类 host 与三空断言。
- 生产 `dist` 中不再包含 `new Function`；release artifact audit 保持 0 findings。

### 退出条件（已满足）

1. `check_format_csp.mjs` 0 failures；
2. 再新增 `specs/formats-open.e2e.mjs`，断言 9 类 host 挂载 + CSP/errors/rejections 三空，
   并纳入 `run_e2e.mjs`/CI；
3. 在 `docs`/triage 或对应模块 Issue 中留痕。

### 定位结论（AG，2026-12-10）

**根因：ED 工具栏的 `FunctionPlotDialog` 在 `open=false` 时仍构建默认函数图预览，触发 `edFunctionPlot.compile()` 的 `new Function`；不是 Agent 侧提前调用，也不是同 chunk 其他依赖。**

证据：

1. 生产 `AgentPanel-*.js` chunk 中唯一的 `new Function` 与唯一的 `eval` 字面量均来自
   `src/services/edFunctionPlot.ts:47` 的 `compile()`；
2. `src/components/ed/FunctionPlotDialog.tsx:191` 的
   `const preview = useMemo(() => buildSvgFromFunctionPlotSpec(...))` 位于 `if (!open) return null`
   **之前**，hooks 规则使其在 `open=false` 时也执行；
3. `src/components/ed/EditorToolbar.tsx:6773` 无条件挂载 `<FunctionPlotDialog open={showFunctionPlot} …/>`，
   `showFunctionPlot` 初始 `false`；
4. 默认 spec `expressions: "x^2 - 4"` → `buildFunctionPlotSvg` → `compile` → `new Function`；
5. 与报告现象吻合：仅 HTML/MD/TXT 等可编辑格式挂载 EditorToolbar（只读预览不挂载），每次打开 2 条记录。

**修复建议（交 ED 组实施）**：在 `FunctionPlotDialog` 的 preview `useMemo` 内先 `if (!open) return {};` 并把 `open`
加入依赖；不放开 CSP、不改 Agent 代码，对话框打开时行为不变。

**后续责任（已完成）**：ED 已实施修复（ED-CSP-EVAL-01）并跑 ED 相关测试；E2E 组已重跑
`check_format_csp.mjs` 并补齐 `specs/formats-open.e2e.mjs` 与 runner/CI；AG 侧无代码改动。

---

## FINDING-VIS-XLSX-01 — XLSX 单元格编辑态黑底黑字（对比度 1.37:1）

- **日期**：2026-12-10
- **严重度**：P0（编辑态内容不可读）
- **状态**：OPEN，待 ED/XLSX 负责人
- **发现来源**：`tests/e2e/investigations/xlsx-cell-edit-contrast.mjs`

### 复现

```bash
BINDER_E2E_APP_BIN=/tmp/binder-e2e-stable/Binder.app \
  node tests/e2e/investigations/xlsx-cell-edit-contrast.mjs
```

### 证据

真实链路：打开 `standard.xlsx` → 创建 `.draft.xlsx` → 名称框 B5 → F2。

```json
{
  "tag": "textarea",
  "ariaLabel": "编辑单元格 B5",
  "text": "16",
  "color": "rgb(0, 0, 0)",
  "backgroundColor": "rgb(35, 38, 33)",
  "contrast": 1.37,
  "rect": { "x": 511, "y": 215, "width": 83, "height": 24 }
}
```

截图：`tests/e2e/artifacts/investigations/xlsx-b5-edit.png`。

### Oracle

编辑态文字/背景对比度必须 ≥4.5:1；当前 1.37:1，FAIL。不能以“选中框可见”代替内容可读。

---

## FINDING-VIS-PPTX-01 — PPTX 图形文本编辑层重置为深色底，未继承源椭圆样式

- **日期**：2026-12-10
- **严重度**：P0（编辑态视觉/样式错误）
- **状态**：OPEN，待 ED/PPTX 负责人
- **发现来源**：`tests/e2e/investigations/pptx-inline-edit-geometry.mjs`

### 复现

```bash
BINDER_E2E_APP_BIN=/tmp/binder-e2e-stable/Binder.app \
  node tests/e2e/investigations/pptx-inline-edit-geometry.mjs
```

### 证据

真实链路：打开 `standard.pptx` → 创建 `.draft.pptx` → 第 2 页 → 选中椭圆（`pptx-obj-4`）→ 双击。

```json
{
  "sourceBbox": { "left": 959.14, "top": 305.53, "width": 302.56, "height": 216.13 },
  "editorBbox": { "left": 960.14, "top": 306.53, "width": 300.56, "height": 214.13 },
  "bboxDeltaMax": 2,
  "editorText": "Ellipse Shape",
  "editorBackgroundColor": "rgb(15, 23, 42)",
  "thumbnailFill": "orange ellipse"
}
```

几何位置正确（≤2px），但编辑层背景为深蓝黑 `rgb(15,23,42)`，未继承源椭圆的橙色填充；
截图 `tests/e2e/artifacts/investigations/pptx-ellipse-editor.png`。

### Oracle

编辑层必须继承源图形的 fill/font/颜色/对齐；不能出现“原图形橙色 → 编辑层深色重置”。
“几何 bbox 正确”不等于“样式正确”，两者必须同时通过。

---

## FINDING-VIS-HTML-01 — HTML 沙箱画布无法从 E2E 顶层观察光标/选区

- **日期**：2026-12-10
- **严重度**：P0（当前验证盲区）
- **状态**：OPEN（验证能力缺口，非产品结论）
- **发现来源**：`frameInfo/frameSelection` 在 `.ed-html-stage-iframe` 上返回
  `E2E_FRAME_UNAVAILABLE`。

### 事实

- `HtmlCanvasEditor` 的 `.ed-html-stage-iframe` 使用 `sandbox="allow-scripts"`，**无 allow-same-origin**；
- 顶层 E2E probe 无法访问 `contentDocument`，因此不能读取 iframe 内 selection/caret；
- 现有 HTML 用例只断言 iframe 挂载/冲突，不证明“光标逐行/容器编辑”问题。

### 需要的验证能力

必须在 `VITE_E2E_HARNESS=1` 下提供**in-frame test-only probe**：通过 `postMessage` 查询
selection/caret、插入文本、读取 DOM 快照；产品运行态不得启用。完成前 HTML 光标问题只能标记
`UNVERIFIED`，不能写 PASS。
