---
文档编号：UI-THEME-DARK-01
文档状态：A
负责模块：CORE
文档职责：深色主题（批次 A：主题基建 + 壳层 + 设置 + 纸张柔化）的执行记录与验证凭据
上游约束：ADP.md、ADU.md §6、docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md（TERM-SYS-001）
直接承接：index.html 首屏脚本、src/store/themeStore.ts、src/styles.css 深色令牌层
使用边界：仅覆盖批次 A；编辑器宿主/画布/第三方渲染（批次 B）与全量收口（批次 C）另记
变更要求：批次 B/C 落地时新建执行记录或续写本节，不改写既有结论
---

# UI-THEME-DARK-01 · 深色主题（批次 A）

任务类型：CODE_CHANGE（IMPLEMENTATION）
人类指令：2026-12-04「深色模式也要做一下……纸张柔化，而且跟随深色模式默认柔化，纸张有自己的调整渠道，不要单独开设并行逻辑。默认跟随系统。开始开发。」

## 1. 用户可见症状

新增可切换的深色主题：默认跟随系统，亦可在「设置 → 通用与外观 → 界面主题」选择浅色/深色并持久化。深色下界面转墨夜中性色，文档纸张保持浅色，并默认柔化为 `#EFEEE7`；用户仍可用既有「页面背景颜色」渠道覆盖。品牌锈红 `#C24A2A` 保持原值。

## 2. 入口点

- `index.html` 内联首屏脚本：样式/React 之前落 `data-theme`、`color-scheme`、底色，避免白闪。
- `src/store/themeStore.ts`：偏好读写、系统外观监听、主题应用、原生窗口主题同步。
- `src/components/settings/SettingsPlaceholders.tsx`：设置项接线。
- `src/styles.css`：`:root` / `html[data-theme="dark"]` 两套令牌；`.editor-paper:not(.ed-dark-page) .ProseMirror` 纸张作用域。
- `src/components/ag/MessageMarkdown.tsx`：聊天内 Mermaid 图随主题重新初始化。

## 3. 相关规则

无 BR-* / X-* 业务规则直接约束主题；约束来源为 TERM-SYS-001（DesignToken）与 A-SYS-C-T-02 §3.1「Token 唯一真值源」。
RULE_MISSING：主题切换未见独立 BR 规则，本次不新增规则。

## 4. 相关链路

不涉及数据/状态链路；仅前端渲染层与本地偏好持久化。所有 CHAIN 行为、IPC 契约、文档格式与持久化 schema 不变。

## 5. 生产者块

无。本次未新增或修改任何 `@GOV` 块。

## 6. 消费者块

无。

## 7. 路径上的空规则块

不适用（无 @GOV 路径变更）。

## 8. boundary 假设

不适用（无 @GOV 块）。

## 9. 运行时假设

- `themeStore` 模块加载即应用一次主题；系统外观变化仅在「跟随系统」时重解析。
- `prefers-color-scheme` 不可用（jsdom/旧 WebView）时按浅色处理。
- Tauri 窗口主题同步为尽力而为：浏览器/无 IPC 环境静默失败，不影响 App 主题。
- 纸张：深色默认柔化通过 `--page-paper` 承载；用户显式页面颜色仍走既有 `--ed-page-bg`（`pageSetup.pageColor` / 视口 `pageColor`），未新增并行设置。
- 文档级「深色护眼页」(`.ed-dark-page`) 独立于全局主题，作用域选择器已排除。

## 10. 疑似不变量破坏

未发现业务不变量破坏风险。关键边界：

- **品牌色不变**：`--rust #C24A2A` / `--rust-2` / `--rust-bg` 浅色原值；深色仅新增 `--accent-text #D9694A` 供小字/图标使用，logo 与填充仍用 `--rust`。
- 浅色视觉基线不变：新增 token 在 `:root` 的取值与原值等价（`--accent-text: var(--rust)`、`--page-paper: #FFFDF8`、`--on-accent: #FFFDF8`），`color: var(--rust)` 统一改为 `color: var(--accent-text)`，浅色结果相同。
- 兼容别名层（`--bg-surface` / `--border` / `--text-*` 等）把历史组件的暖色兜底收敛到当前语义层，浅色与深色行为一致。
- 打印：`@media print` 强制浅色纸面，不受深色影响。
- 编辑器纸张：`.editor-paper:not(.ed-dark-page) .ProseMirror` 内重绑纸墨 token，避免深色主题把纸张染黑。

## 11. 验证计划与结果

- `npm run build`（tsc + vite）：通过。
- `npm test`：18 failed / 1119 passed；失败集合与本次改动前完全一致（EditorControls / EditorCore / EditorExtensions / pptxP0 / web_research / test_governance / agRuntime / edProjection / workspaceRuntime），无主题相关新增失败。
- 运行时探针（headless Chrome，真实 `themeStore` + 真实 `styles.css`）：
  - dark → `data-theme=dark`，`--bg-page #171916`、`--page-paper #EFEEE7`、`--ink #E7EAE3`、`--rust #C24A2A`、`--accent-text #D9694A`、`--forest #5C9A72`，`localStorage=binder.ui.theme:dark`。
  - light → `data-theme=light`，`--bg-page #F7F5EF`、`--page-paper #FFFDF8`、`--ink #2B302B`、`--rust #C24A2A`、`--accent-text #C24A2A`。
- 设置项功能验证：真实渲染 `GeneralAppearanceSettingsView`，将主题下拉切到 `dark` 后 `data-theme` 由 `light` 变为 `dark`，store 解析值为 `dark`。
- 视觉核对（截图存 `.design-preview/out/dark-mode-batchA-*.png`）：工作台、组件样张、设置中心在深色下无残留浅色块；浅色基线无变化。

## 文件范围结论

允许修改的文件：

```
index.html
src/store/themeStore.ts
src/components/settings/SettingsPlaceholders.tsx
src/components/ag/MessageMarkdown.tsx
src/components/ed/EditorToolbar.tsx
src/styles.css
src/shell/App.tsx
src-tauri/src/lib.rs
src/components/ed/EditorToolbar.tsx
src/components/ed/pptx/PptxRibbon.tsx
scripts/audit_ui_colors.mjs
package.json
.governance/issues/UI-THEME-DARK-01.md
```

禁止修改：上述之外的文件（尤其 ADU.md / ADP.md / AGENTS.md / CLAUDE.md / APC / ADUS / 测试注册表 / 文档内容渲染引擎）。

范围说明：未写入 `.governance/active_scope.json` 顶层 Scope Lock。原因：该文件仍被并行的 AG-MAP/AG-STREAM 会话持续写入，读改写存在覆盖他人工作包的风险；本次以人类直接指令作为授权凭据。

## 批次 B 落地（2026-12-04）

范围：编辑器 chrome 与内容预览的深色适配。

- Ribbon 浮层/输入/下拉/链接浮条（`.ed-rb-*`、`.ed-link-*`）：白底与石板灰边框改为 `--bg-card` / `--bg-elevated` / `--rule*` / `--ink*`，浅色下与原值等价。
- 图表数据弹窗（`.ed-chart-modal*`、`.ed-chart-grid*`）：弹窗壳、输入、按钮、表头、危险删除按钮全部 token 化；图表预览框与图表画框保持浅色内容。
- 编辑队列（`.edit-queue-*`）：白底条目与蓝色提交按钮改为卡片底 + 品牌红；危险删除按钮语义色。
- 评论（`.ed-comment-*`）：已解决卡片、引用块、输入锚点在深色下改为暖色淡染 + 浅色文字；浅色下不变。
- 图像工具浮条（`.ed-img-*`）、拼音候选（`.ed-rb-pinyin-*`）、页眉页脚预设 chip（`.ed-hf-rich-chip.is-preset`）、HTML SID chip 等白底输入/按钮 token 化。
- 缩略图 / 小地图：克隆内容强制走 `--page-paper` 纸面与纸墨 token（`.paper-clone` / `.outline-thumb-mirror`），深色界面下缩略图仍是浅色文档。
- 聊天工具卡截图底衬由 `#fff` 改为 `--bg-sunken`，避免深色下出现白框；PPTX 表格插入浮层改 `--bg-card`。
- Spotlight 高亮光晕由遗留蓝色改为品牌红，与 `--accent` 一致。
- DOCX 预览警告条由 `#FEF9C3/#EAB308` 改为 `--gold-bg/--gold`。

保留浅色内容（不随主题反色）：文档纸面、图表画框/预览、样式卡缩略图、页眉页脚模板缩略图、音乐预览、表格样式卡、HTML stage 内容、XLSX 网格内容。

验证：`npm run build` 通过；`npm test` 18 failed / 1119 passed，与批次 A 完全一致（无新增失败）；编辑器 chrome 样张（`.design-preview/out/dark-mode-batchB-chrome.png`）逐项核对。

## 批次 C 落地（2026-12-04）

范围：收口门禁、对比度配平、原生菜单入口与回归验证。

### C1. 色彩门禁

新增 `scripts/audit_ui_colors.mjs` + `npm run check:colors`：

- 拦截 `src/styles.css` 与 `src/**/*.tsx` 中“不透明白底 / 半透明白面板（α ≥ 0.5）”；
- 文档内容与样式缩略图通过 `ALLOW_SELECTOR` / `ALLOW_FILE` 白名单豁免（图表画框、样式卡、幻灯片缩略图、HTML stage 等）；
- `@media print` 内的打印浅色兜底不拦截；
- 当前全仓 106 个 tsx 文件扫描通过。

### C2. 对比度矩阵（token 对）

| 组合 | 浅色 | 深色 |
|---|---|---|
| 正文 ink / page | 12.34 | 14.55 |
| 次正文 ink-2 / page | 8.76 | 10.79 |
| 次要 ink-3 / page | 5.95 | 7.99 |
| 弱文本 ink-4 / page | 3.24 | 4.54 |
| 品牌红 / page | 4.47 | 3.63（仅填充/大图标） |
| 小字红 accent-text / page | 4.47 | 5.38 |
| 小字红 accent-text / card | 4.80 | 4.66 |
| 接受绿 / card | 5.92 | 4.61 |
| 进行中黄 / card | 3.11（既有） | 7.04 |
| 反白 / 品牌红 | 4.80 | 4.80 |

按此表把深色 `--accent-text` 由 `#D9694A` 配平为 `#DC6E50`（card 上 4.43 → 4.66）。浅色 `--gold` 3.11 为既有取值，未在本次改动。

### C3. 原生菜单入口

macOS `View` 菜单新增 `Follow System / Light / Dark` 三项，菜单只广播 `sys:theme-preference`，前端 `App` 监听后交给 `themeStore` 统一解析与持久化，不新增并行主题逻辑。

### C4. 验证

- `npm run build`：通过。
- `npm run check:colors`：通过。
- `cargo check --manifest-path src-tauri/Cargo.toml`：通过（既有 warning 不变）。
- `npm test`：18 failed / 1120 passed，失败集合与批次 B 一致，无新增失败。
- 打印：`@media print` 强制浅色纸面为静态规则验证；headless 打印默认不输出背景色，未做像素级打印验收（待真机）。

### C5. 未完成的真机项（需人工）

- 逐宿主真机截图（DOCX / PPTX / XLSX / HTML / PRV）：当前环境无可用文档会话，改为组件样张覆盖 chrome；文档纸面策略由 token 保证。
- 深浅切换/重启/打印的本机像素级验收。
- 菜单项 check 态同步（当前为三个普通菜单项，不显示当前选中态）。

## 画布跟随主题修正（2026-12-04 · v1.3）

人类澄清的模型：窗口内的**画布**跟随浅/深主题；**纸张、PPT 幻灯片、HTML 内容区**是独立内容面，各自取色。

### 根因

`edViewPrefsStore` 在模块加载时无条件把 `--canvas-bg` 写成浅色默认 `#EDEEE7`（内联样式优先级高于 `html[data-theme="dark"]`），导致深色下画布仍是浅色。

### 修正

- 画布偏好默认值改为空字符串 =「跟随主题」：不写内联 `--canvas-bg`，由 `:root`（浅 `#EDEEE7`）/ 深色令牌（`#141614`）决定；只有用户显式选色才写内联并持久化。
- 预设新增「跟随主题」（渐变示意），自定义色输入在跟随态显示当前主题画布色；切回「跟随主题」时删除 `binder.ui.canvasBg`。
- 统一画布宿主令牌：`.editor-paper`（DOCX/Markdown/TXT 编辑画布）、`.prv-body`（通用预览画布）、`.ed-html-canvas-host`（HTML 编辑画布）改走 `--canvas-bg`；`.docx-preview` / `.pptxpreview` 原已使用。
- 内容面保持独立：纸张 `--page-paper`、PPT 幻灯片白底、HTML stage 白底、XLSX 网格内容均不随画布/主题变化。

### 验证

- 运行时探针：dark 跟随 → `#141614`；light 跟随 → `#EDEEE7`；显式 `#EAECEF` → 覆盖并持久化；切回跟随 → 恢复主题色且删除存储。
- 视觉样张：深/浅两版“画布 + 纸张 + 幻灯片 + HTML stage”同屏核对，画布变色、内容面保持浅色。
- `npm run build` / `npm run check:colors` 通过。

## 待办（批次 B / C）

- 批次 B：编辑器 chrome（ribbon 浮层、评论、附件托盘、spotlight、图表弹窗）、XLSX canvas `THEME`、PPTX 画布、minimap、MathLive；编辑器内散落的 `#fff` 面板。
- 批次 C：全量硬编码色扫描与门禁、对比度矩阵、逐宿主截图、深浅切换/重启/打印回归；`View` 菜单/命令面板主题入口。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-04 | v1.0 | 批次 A 落地：主题基建、深色令牌、设置接线、纸张柔化、Mermaid 主题、打印浅色 |
| 2026-12-04 | v1.1 | 批次 B 落地：编辑器 chrome、图表弹窗、编辑队列、评论、缩略图/小地图、工具卡截图底衬、Spotlight、预览警告条 |
| 2026-12-04 | v1.2 | 批次 C 落地：色彩门禁、对比度配平、原生 View 菜单；真机宿主截图与打印像素验收待人工 |
| 2026-12-04 | v1.3 | 画布跟随主题修正：默认跟随浅/深令牌，显式选色才覆盖；纸张/幻灯片/HTML 内容独立 |
