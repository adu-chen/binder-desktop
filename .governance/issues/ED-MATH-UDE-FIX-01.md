---
文档编号：ED-MATH-UDE-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 7 ED 模块修复：支持 LaTeX 数学字体/文本宏与间距命令转 OMML、UDE 暂存前置公式预检拒止未知宏、页眉页脚 {PAGE}/{NUMPAGES} 域零漂移往返、以及建表单 InlineRunSpec 对象兼容防崩
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-ED-M-T-01_编辑器技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/ED-MATH-UDE-FIX-01.json 与 src/docxEngine/math.ts、src/docxUde/*
使用边界：严格限定于 ED 管辖的 src/docxEngine/math.ts 与 src/docxUde/*，严禁触碰 AG / SYS / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-MATH-UDE-FIX-01

## 1. 用户可见症状
1. **[F1]** 含 `\mathcal` / `\mathbb` / `\mathbf` / `\boldsymbol` / `\!` / `~` 等常用数学宏的公式在落盘转 OMML 时失败，且未在 UDE 暂存阶段拦截未知宏，导致错误延迟至保存阶段才暴露。
2. **[F2]** `headerFooter.set('第 {PAGE} 页 / 共 {NUMPAGES} 页')` 在紧邻水合与保存重开路径存在域占位剥离或 `contentHash` 漂移。
3. **[F4]** `block.insert(table)` 单元格传入单个 `InlineRunSpec` 对象或空对象 `{}` 时触发 `TypeError: {} is not iterable`。

## 2. 入口点
- `src/docxEngine/math.ts`
- `src/docxUde/adapters.ts`
- `src/docxUde/blockAndObjectOps.ts`
- `src/docxUde/state.ts`

## 3. 相关规则
- `BR-ED-DATA-001`、`BR-ED-DATA-003`、`BR-DOC-DATA-002`

## 4. 相关链路
`ED-DOCX-UDE` → `ED-EDIT` / `ED-SAVE`

## 5. 生产者块
- `src/docxEngine/math.ts`、`src/docxUde/adapters.ts`、`src/docxUde/blockAndObjectOps.ts`、`src/docxUde/state.ts`

## 6. 消费者块
- `src/docxUde/docxUde.test.ts` 与 `AG` `docx_edit` / `docx_inspect` 调用方

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块；`state.ts` 公式预检 `catch` 返回结构化 `INVALID_MATH_LATEX` 阻断诊断。

## 8. boundary 假设
- `latexToOmml` 保持纯函数语义；未知 LaTeX 宏在 UDE 暂存阶段前置拦截并返回 `reason: "invalid_math_latex"`；建表单元格容忍单个 `InlineRunSpec` 对象与空对象并安全归一化。

## 9. 运行时假设
- 新增 2 条前端回归测试均采用单行 `// covers:` 格式，纳入测试治理基线（ED: `585 -> 587`）。

## 10. 疑似不变量破坏
- 无破坏；保持现有 OMML、页眉页脚与表格 UDE 契约向后兼容。

## 11. 验证计划
- `npx vitest run src/docxUde/docxUde.test.ts`
- `npx tsc --noEmit`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/ED-MATH-UDE-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 ED 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 7 ED 公式 OMML、UDE 预检、页眉页脚域往返与建表单元格容错 Issue Trace） |
