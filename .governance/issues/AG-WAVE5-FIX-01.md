---
文档编号：AG-WAVE5-FIX-01
文档状态：A
负责模块：AG
文档职责：Wave 5 收口派单（AG 侧 · P1/P2）：杜绝对非文本块误调 block.replace、遏制简单新建 .md 过度探索并规范 renderMode/视觉诚实表述、修复 TaskRunDock 终态 10/11 进度偏差
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-AG-M-T-01_代理技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/AG-WAVE5-FIX-01.json 与 AG 源码、提示词及单测
使用边界：严格限定于 AG 管辖文件，严禁触碰 DE / SYS / ED / WS / DOC / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-WAVE5-FIX-01

## 1. 用户可见症状
1. **[P1 / A1]** 模型修改 `columnChart`、`coverPage`、`table` 等对象块时误调 `block.replace`，连续触发 `UDE_BLOCK_NOT_TEXTBLOCK`。
2. **[P1 / A2]** 仅要求新建独立简单 `.md` 文档时，模型仍连跑 7–9 次 `list_docs`/`workspace_glob`/`search_text`/`docx_inspect` 过度探索；终态汇报偶将主窗口实时审计误写为“离屏渲染”或出现视觉能力表述自相矛盾。
3. **[P2 / F6-UI]** `TaskRunDock` 在 `run.status === "completed"` 终态（非 `update_plan` 路径存在已恢复的中间失败工具步或残留未执行候选步）仍显示 `10/11`（91%），与“已结束 · 已完成”徽章冲突。

## 2. 入口点
- `src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`、`src-tauri/src/ag/prompts.rs`
- `src/components/ag/TaskRunDock.tsx`、`src/components/ag/AgentUI.test.tsx`

## 3. 相关规则
- `BR-AG-DATA-002`、`BR-AG-DATA-018`、`BR-SYS-STATE-008`

## 4. 相关链路
`AG-TURN` → `AG-TOOL`

## 5. 生产者块
- `src-tauri/src/ag/prompts.rs`

## 6. 消费者块
- `src/components/ag/TaskRunDock.tsx`、`src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `TaskRunDock` 在 `workingPlanSteps` 模式下保持对未完成计划步骤的诚实展示（仅将 `completed`/`cancelled` 计为已收口）；在非计划工具轨迹模式下，当 `run.status === "completed"` 且无活跃回合/待裁决时，剔除过期的 `candidateSteps` 并将已自愈恢复的终态 `observedSteps` 计为已完成（展开明细仍保留各步真实状态图标 `✓`/`✕`）。

## 9. 运行时假设
- `format/docx.md` 严格受 `PACK_FORMAT_DOCX.max_tokens = 400` 约束；`editorial-docx.md` 严格受 frontmatter `max_tokens <= 1500` 约束。
- 本单新增 AG 前端单测 +1（`248 -> 249`）。

## 10. 疑似不变量破坏
- 无破坏；保持 `AgentTurn` 隔离与 `TaskRunDock` 活动态进度口径不变。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::prompts -- --test-threads=1`
- `npx vitest run src/components/ag/AgentUI.test.tsx`
- `npx tsc --noEmit`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/AG-WAVE5-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 AG 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（从 AG-DE-WAVE5-FIX-01 按模块拆分出 AG 侧独立 Issue Trace） |
