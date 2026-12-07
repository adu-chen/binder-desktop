---
文档编号：ED-WAVE8-MATH-HASH-COLWIDTH-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 8 ED 模块修复：支持 L2 范数与分隔符宏（\|/\big*/\Vert/\vert/\mid/\langle/\rangle）OMML 转换与预检、消除活跃编辑器默认属性/TrailingNode 补全导致的同 docRevision 假 UDE_STALE_DOCUMENT、修复多列表格缩窄列宽遗留 col.minWidth 与跨页重复表头同步
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-ED-M-T-01_编辑器技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/ED-WAVE8-MATH-HASH-COLWIDTH-FIX-01.json 与 ED 源码及单测
使用边界：严格限定于 ED 管辖文件，严禁触碰 AG / SYS / ENT / GW / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-WAVE8-MATH-HASH-COLWIDTH-FIX-01

## 1. 用户可见症状
1. **[F3]** 含 `\|` / `\big*` / `\Vert` / `\vert` / `\mid` / `\langle` / `\rangle` 等 L2 范数与定界符宏的 LaTeX 公式无法转 OMML。
2. **[F2]** 活跃编辑器水合或补全默认属性/TrailingNode 后，虽然 `docRevision` 未变，却触发假 `UDE_STALE_DOCUMENT` 阻断。
3. **[B1-b]** 缩小多列表格列宽时遗留 `col.minWidth` 未清除且跨页重复表头宽度不同步，极端 `1px` 列宽未钳制 `>= 24px`。

## 2. 入口点
- `src/docxEngine/math.ts`、`src/docxEngine/v2SessionStore.ts`
- `src/docxUde/adapters.ts`、`src/docxUde/fingerprint.ts`、`src/docxUde/state.ts`、`src/docxUde/types.ts`
- `src/components/ed/extensions/OoxmlNativeAttrsExtension.ts`、`src/components/ed/extensions/Pagination.ts`

## 3. 相关规则
- `BR-ED-DATA-001`、`BR-ED-DATA-003`、`BR-DOC-DATA-002`

## 4. 相关链路
`ED-DOCX-UDE` → `ED-EDIT` / `ED-PAGINATION`

## 5. 生产者块
- `src/docxEngine/math.ts`、`src/docxUde/fingerprint.ts`、`src/components/ed/extensions/OoxmlNativeAttrsExtension.ts`、`src/components/ed/extensions/Pagination.ts`

## 6. 消费者块
- `src/docxUde/docxUde.test.ts`、`src/components/ed/extensions/EditorExtensions.test.ts`

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `fingerprint` 归一化排除默认属性与 TrailingNode 噪音，保证同 `docRevision` 零假过期；列宽钳制下限 `>= 24px`，缩窄时清理遗留 `minWidth` 并同步分页重复表头。

## 9. 运行时假设
- 新增 2 条前端回归单测均采用单行 `// covers:` 格式，纳入测试治理基线（ED: `587 -> 589`）。

## 10. 疑似不变量破坏
- 无破坏；保持现有文档哈希语义与分页器契约向后兼容。

## 11. 验证计划
- `npx vitest run src/docxUde/docxUde.test.ts`
- `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts -t "ED-TABLE-COLWIDTH-CLIP-FIX-01"`
- `npx tsc --noEmit`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/ED-WAVE8-MATH-HASH-COLWIDTH-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 ED 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 8 ED 范数公式、零假过期哈希与跨页表格列宽同步 Issue Trace） |
