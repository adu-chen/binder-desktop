# Issue Trace: ED-MD-MATH-PASSTHROUGH-01

- **Task ID**: `ED-MD-MATH-PASSTHROUGH-01`（对应 `DEF-R2-P1-02`）
- **Owner**: ED-DOCX（Markdown Codec）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-10 人类派单「指令 B · 发往 ED-DOCX 工作组（修复 DEF-R2-P1-02）」，二选一方案中采用推荐的方案 1。
- **状态**: 执行中，`confirmation: YES`。

## 1. 目标

修复含 `$...$` / `$$...$$` LaTeX 公式的 Markdown 文档在编辑保存后被双重转义破坏的问题：
未触碰的公式源码必须在磁盘上逐字节无损。

## 2. 根因

`src/components/ed/markdown/markdownCodec.ts` 走 `@tiptap/markdown` 的「文本节点 ⇄ Markdown」路径，没有任何数学透传规则：

1. **解析侧**：`markdownManager().parse()` 把公式当普通文本处理，marked 的转义规则会吃掉公式内的可转义字符
   （`\,` → `,`、`\{` → `{` 等），信息在进入编辑器前已丢失。
2. **序列化侧**：`markdownManager().serialize()` 对文本节点中的 `\`、`_` 等自动补反斜杠，
   `\alpha` 变 `\\alpha`、`\int_0^1` 变 `\\int\_0^1`。
3. **守卫失守**：随后的 parse→serialize→parse 语义等价校验只比较「转义后的纯文本」，
   转义与反转义在语义层抵消，破坏后的源码被放行。

## 3. 修复（方案 1：双向占位透传，不引入 Math 节点）

- 新增 `protectMathSpans` / `restoreMathIn*`：解析前把 `$$...$$`（可跨行）与 `$...$`（单行、未转义、
  首尾非空白）替换为私有区占位符，解析完成后再把原文逐字还原进文本节点——编辑器里显示的仍是公式原文；
- 序列化前对文本节点做同样占位，`@tiptap/markdown` 不再看到公式内字符，输出后再逐字还原；
- 往返守卫新增「公式原文逐字等价」校验：源 JSON 与最终 Markdown 中提取的公式数组必须完全一致，
  任一不一致即 `ED_MARKDOWN_ROUNDTRIP_FAILED`，拒绝写盘；
- `inspectMarkdownSource` 维持放行（不改行为），仅同步注释口径。

不引入 Math 节点/schema 变更；代码块、行内代码、货币 `$5`、未成对 `$` 均不受影响。

## 4. 验证

| # | 命令 | 期望 |
|---|---|---|
| 1 | `npx vitest run src/components/ed/markdown/markdownCodec.test.ts` | 全绿（新增回归用例） |
| 2 | `npx vitest run src/components/ed/EditorCore.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/services/edRuntime.test.ts` | 全绿（Codec 既有消费方不回退） |
| 3 | `npx tsc --noEmit` | exit 0 |
| 4 | `npm run test:governance` | ED 测试文件基线同步后通过 |

## Scope Lock

- 允许修改：`.governance/issues/ED-MD-MATH-PASSTHROUGH-01.md`、`.governance/scopes/ED-MD-MATH-PASSTHROUGH-01.json`、
  `.governance/active_scope.json`、`.governance/test-governance.json`、
  `src/components/ed/markdown/markdownCodec.ts`、`src/components/ed/markdown/markdownCodec.test.ts`。
- 禁止修改：`src/components/ag/**`、`src-tauri/**`、`cloud/**`、`ADU.md`、`ADP.md`、`AGENTS.md`、
  `CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-*`。
