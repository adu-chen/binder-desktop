# ED-HTML-2-1-SPLITVIEW-SYNC-01 · 双视图防抖增量同步与双向定位

状态：A。承接 2026-12-08 Phase 2 派单单 1。

## Issue Trace（压缩）

1. **症状**：源码面板每敲一个字就重建一次 `binder-preview://` 会话与 iframe（审计 §B3）；热补丁不推进预览基线，切视图后画布回退旧内容；源码光标与画布选中互不联动（DiffCard 定位源码不跳行）。
2. **入口**：`HtmlCanvasEditor.tsx` 预览 effect → `openHtmlPreview`；`codePane.tsx` updateListener；`parseMap.findElementCoveringOffset`。
3. **规则**：`BR-ED-DATA-010`、`BR-PRV-DATA-004`。
4. **链路**：`ED-EDIT → PRV-VIEW`。
5. **生产者**：`BR-ED-DATA-010-DATA-ED-ED-EDIT-167`（探针注入）。
6. **消费者**：`BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170`（画布宿主）。
7. **空规则块**：无。
8. **boundary**：纯文本节点变化走 `set_text_node` 热补丁且不改 `previewEpoch`；结构/属性/脚本变化回退全量重载；源码编辑 200ms 防抖，真值即时更新、日志按输入 burst 合并。
9. **运行时假设**：`<script>/<style>` 内容变化、元素增删、属性变化一律全量重载。
10. **不变量**：磁盘真值与 `serializeHtmlUdeForDisk` 不受影响。
11. **验证**：`tsc --noEmit`、`vitest edRuntime/EditorCore`、`cargo test ag::html_ude_tools`。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files: [HtmlCanvasEditor.tsx, components/ed/html/*, htmlUde/codePane.tsx, htmlUde/inspectorRuntime.ts, htmlUde/parseMap.ts, htmlUde/types.ts, 测试]
forbidden_files: [Workbench.tsx, deService/edService/prvService, prv/routes.rs, ADUS.md, scripts/test_governance.test.mjs, 任意 xlsx/pptx]
```

## Task Runtime Report

- **task_id**: `ED-HTML-2-1-SPLITVIEW-SYNC-01`
- **status**: `IMPLEMENTED（待审阅）`
- **changed_files**:
  - `src/components/ed/html/htmlSourceSync.ts`（新增：文本节点增量 diff + 实体解码）
  - `src/htmlUde/codePane.tsx`（源码光标→画布选中、画布选中→源码精确滚动/选区、`revealOffset` 定位）
  - `src/htmlUde/inspectorRuntime.ts`（`set_text_node` 热补丁）
  - `src/htmlUde/types.ts`（热补丁契约扩展）
  - `src/components/ed/HtmlCanvasEditor.tsx`（预览基线 ref + generation、200ms 防抖、日志 burst 合并、切视图重建）
  - `src/services/edRuntime.test.ts`（+1）、`src/components/ed/EditorCore.test.tsx`（+1）
- **validation**:
  - `npx tsc --noEmit`：通过（0 error）。
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：通过 15/15（含「热补丁后切视图不回退」与源码定位）。
  - `npx vitest run src/services/edRuntime.test.ts`：通过 77/77（含文本节点增量补丁/结构回退判定）。
- **验收对照**：
  1. 200ms 防抖 + 增量优先：`schedulePreviewSync` 仅在文本节点级差异时发 `set_text_node`；结构/属性/`<script>`/`<style>` 变化回退整页重载。
  2. 基线同步：预览以 `previewDocRef` 为准，热补丁后同步推进；切视图若落后真值则用最新真值重建一次。
  3. 双向定位：源码选区→`onSelectSid`→画布高亮；画布/DiffCard 选中→`codePane` 选中并滚动到节点起止区间。
- **unresolved_items**:
  - Vault 折叠开启且存在折叠项时，源码→画布的精确映射退化为不映射（仅在展开视图生效）；折叠态的画布→源码用片段搜索兜底。
  - 源码每次击键仍会重建 parseMap（真值即时更新所需），仅预览重建被防抖；后续可再做解析节流。
  - `src/htmlUde/codePane.tsx` 与 `src/htmlUde/types.ts` 不在派单原列（派单写“components/ed/html 内 codePane”），实际路径为 `src/htmlUde/codePane.tsx`；已按“含源码面板 codePane”的显式意图纳入本单 allowed_files。
