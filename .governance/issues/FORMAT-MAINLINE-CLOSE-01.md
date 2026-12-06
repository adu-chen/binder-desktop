---
文档编号：FORMAT-MAINLINE-CLOSE-01
文档状态：A
负责模块：ED（导出目标/源码高亮）+ PRV（预览导出能力）
文档职责：格式主线收尾——导出目标双源收口、PlainText 语法高亮懒加载、移除 tableData 薄别名
上游约束：ADU.md、ADP.md、A-ED-M-T-01（§3.4）、A-PRV-M-T-01、A-SYS-C-T-02（§5.2 BR-SYS-DATA-012）
直接承接：2026-12-05 人类《格式主线收尾》任务指令
使用边界：只做目标来源统一与只读高亮，不引入补全/lint/格式化；不改导出协议与格式表语义
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — FORMAT-MAINLINE-CLOSE-01

## 1. 用户可见症状

无新增功能；导出菜单的可用目标在 `exportTargets.ts` 与 `PrvToolbar` 各判一次，新增目标需改两处；纯文本/代码宿主无语法高亮，代码可读性弱。

## 2. 入口点

- `src/components/ed/exportTargets.ts`（编辑器导出菜单）
- `src/components/prv/PrvToolbar.tsx`（原生 docx 预览导出菜单）
- `src/components/ed/PlainTextEditor.tsx`（语言扩展挂载点）
- `src/services/tableData.ts`（`isTableFile` 薄别名）

## 3. 相关规则

`BR-SYS-DATA-012`（格式能力单一真源）、`BR-ED-DATA-013`（纯文本宿主契约）、`BR-PRV-DATA-002`（导出）。

## 4. 相关链路

`ED-EDIT`、`PRV-VIEW`。不新增链路。

## 5. 生产者块

`BR-SYS-DATA-012-DATA-SYS-PRV-VIEW-001`（格式表）；新增 `BR-ED-DATA-013-QUERY-ED-ED-EDIT-357`（语言懒加载）。

## 6. 消费者块

`EditorToolbar`/`Editor`、`PrvToolbar`、`PlainTextEditor`、`tableData`、测试。

## 7. 路径上的空规则块

无新增。

## 8. boundary 假设

- 导出目标顺序与内容由 `FORMAT_SPECS.exportTargets` 决定；PDF 仍只经打印，不进入预览导出菜单。
- 语言包只提供语法树/高亮，不引入 lint/补全；未知扩展名返回 null。

## 9. 运行时假设

- 语言包为动态 import（Vite 分块）；离线不影响编辑，加载失败静默保持纯文本。

## 10. 疑似不变量破坏

- 更换导出目标来源后，现有 docx/md/txt/html 菜单项与顺序不变。
- 移除 `isTableFile` 后不得有生产消费者；测试改用格式表断言。

## 11. 验证计划

`npx tsc --noEmit`、`npm run build`、`EditorCore`（语言加载）、`PrvToolbar`/`EditorControls`（导出目标）、`prvRuntime`/`systemRuntime`（表格式判定）、`governance:generate` + `governance:audit`。

## 文件范围结论

允许：`src/components/ed/exportTargets.ts`、`PrvToolbar.tsx`、`PrvToolbar.test.tsx`、`PlainTextEditor.tsx`、`EditorCore.test.tsx`、`EditorControls.test.tsx`、`tableData.ts`、`prvRuntime.test.ts`、`systemRuntime.test.ts`、`package.json`、`package-lock.json`、`scripts/test_governance.test.mjs`、`docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`、`.governance/issues/FORMAT-MAINLINE-CLOSE-01.md`、`.governance/active_scope.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`（生成）。

禁止：治理控制文档、`governance.config.json`、`.governance/test-governance.json`、`src-tauri/**`、其它模块业务代码。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类《格式主线收尾》指令）
- `scope_reason`: 只收口导出目标来源、补只读语法高亮、移除薄别名。

---

## Task Runtime Report — FORMAT-MAINLINE-CLOSE-01

### 0. final_state

`READY`。导出目标双源收口完成；`tableData.isTableFile` 已移除且测试迁移到 `FORMAT_SPECS`；PlainText 宿主按扩展名懒加载语法高亮（9 个语言包）；`tsc`/`build`/`generate`/`audit` 全绿。

### 1. changed_files

- `src/components/ed/exportTargets.ts`（改为 `FORMAT_SPECS.exportTargets` 派生，菜单顺序不变）
- `src/components/prv/PrvToolbar.tsx`（预览导出目标改查 `FORMAT_SPECS`，去掉 `ext === "docx"` 判定）
- `src/services/tableData.ts`（移除 `isTableFile` 薄别名）
- `src/components/ed/PlainTextEditor.tsx`（`languageCompartment` + 按扩展名动态 import 语言包；json/yaml/yml/xml/css/js/ts/py/sql）
- `src/components/ed/EditorCore.test.tsx`（+1 语言加载用例）
- `src/services/prvRuntime.test.ts` / `src/services/systemRuntime.test.ts`（表格式判定迁移到 `FORMAT_SPECS` / `resolvePreviewKind`）
- `package.json` / `package-lock.json`（新增 `@codemirror/lang-{json,yaml,xml,css,javascript,python,sql}`）
- `scripts/test_governance.test.mjs`（ED 测试计数 569→570）
- `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`（§3.4 高亮边界 + v1.75）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（生成）
- `.governance/issues/FORMAT-MAINLINE-CLOSE-01.md`、`.governance/active_scope.json`

### 2. validation

- `npx tsc --noEmit` # passed
- `npm run build` # passed（27.79s；语言包为独立动态 chunk）
- `npm run governance:generate` # passed（746 @GOV / 138 规则 / 263 REQ_MAP / 201 测试资产 / 1998 用例）
- `npm run governance:audit` # passed（0 findings / 0 failed checks）
- 定向：`EditorCore -t 懒加载语法高亮` 1/1；`PrvToolbar + prvRuntime` 37/37；`EditorControls -t 纯文本模式` 1/1；`systemRuntime` 26/26
- 全量前端/Rust 本轮未重跑（改动集中在上述定向路径；依赖安装未改运行时版本，仅新增）

### 3. 环境说明

- 直接 `npm view` 因 `~/.npm` 权限失败；改用 `npm_config_cache=/tmp/npm-cache` 后 registry 可用，`npm install` 成功新增 9 个包。若团队环境同样受限，建议把 npm cache 指到可写目录（非本仓库配置变更）。

### 4. unresolved_items

- `package.json`/`package-lock.json` 同时含工作区并行改动（clean 脚本、test:gateway 缩进），提交时需一并确认。
- 语言包只做高亮；`.toml` 无官方 lang 包，仍为纯文本。
- 未跑全量前端/Rust 套件（本轮为 S 级收尾，定向与治理门禁已过）。
