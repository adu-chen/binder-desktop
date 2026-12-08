# ED-HTML-3-1-VISUAL-HOOK-PCG-01 · 穿透 iframe 视觉接口与 PCG 收口

状态：A。承接 2026-12-08 最终收官派单。

## Issue Trace（压缩）

1. **症状**：`ui_audit_layout` / `ui_capture_visual` 在父窗口 DOM 上审计/截图，跨源 iframe 只能截到白框；PCG 仍把独立 HTML 描述为 TipTap 往返，HTML 专项能力无登记。
2. **入口**：`src/htmlUde/sessionStore.ts`（预览帧表）、`HtmlCanvasEditor` 消息监听、`edHtmlUdeBridge.ts`、`.governance/product-capability-registry.json`。
3. **规则**：`BR-ED-DATA-010`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`。
4. **链路**：`ED-EDIT → PRV-VIEW`；PCG 追踪 `ED-EDIT`。
5. **生产者**：`BR-ED-DATA-010-DATA-ED-ED-EDIT-167`（探针通道）。
6. **消费者**：SYS `layoutAuditProbe.ts` / `visualCapture.ts`（下一棒接线）。
7. **空规则块**：无。
8. **boundary**：新增接口只读；`run_probe` 带 `requestId`，响应按 relPath+requestId 精确匹配；超时回退同指纹最近报告。
9. **运行时假设**：截图走冻结快照栅格化（SVG foreignObject → canvas），不依赖跨源 iframe DOM 读取。
10. **不变量**：不改文档真值、不改预览协议既有消息语义（新增可选字段）。
11. **验证**：`tsc --noEmit`、Vitest、`npm run product:audit`。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files: [htmlUde/{inspectorRuntime,sessionStore,types,index}, HtmlCanvasEditor.tsx, edHtmlUdeBridge.ts, product-capability-registry.json, edRuntime.test.ts, issue/scope]
forbidden_files: [layoutAuditProbe.ts, visualCapture.ts, deService/edService/prvService, Workbench.tsx, scripts/test_governance.test.mjs, ADUS.md, active_scope.json, PPTX/XLSX]
```

## Task Runtime Report

- **task_id**: `ED-HTML-3-1-VISUAL-HOOK-PCG-01`
- **status**: `IMPLEMENTED（待审阅）`
- **changed_files**:
  - `src/htmlUde/types.ts`（`run_probe.requestId` / `probe_report.requestId` 可选字段）
  - `src/htmlUde/inspectorRuntime.ts`（探针回传 requestId；新增 `renderHtmlSnapshotToPngDataUrl`）
  - `src/htmlUde/sessionStore.ts`（`requestActiveHtmlLayoutProbe` / `resolveHtmlProbeRequest` / `requestActiveHtmlVisualCapture`）
  - `src/components/ed/HtmlCanvasEditor.tsx`（消息回填 requestId、根容器 `data-html-canvas-stage` / `data-html-rel-path`）
  - `src/services/edHtmlUdeBridge.ts`（对外 re-export 两个只读 API 与响应类型）
  - `.governance/product-capability-registry.json`（修正 `VAR-EDIT-HTML-ROUNDTRIP`，新增 3 个 HTML 变体）
  - `src/services/edRuntime.test.ts`（+1 用例）
- **公开签名**:
  - `requestActiveHtmlLayoutProbe(relPath: string, timeoutMs?: number): Promise<{ ok: boolean; report?: HtmlProbeReportV2; stale?: boolean; error?: string }>`
  - `requestActiveHtmlVisualCapture(relPath: string, options?: { maxWidth?: number; maxHeight?: number }): Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; error?: string }>`
- **validation**:
  - `npx tsc --noEmit`：通过（0 error）。
  - `npx vitest run src/services/edRuntime.test.ts`：通过 80/80（含 requestId 通道、host_unavailable 契约）。
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：通过 16/16。
  - `npm run product:audit`：**passed**（findings 0 / warnings 0；variants 27）。
  - `npm run test:governance`：`expected 677 to be 669`（SYS 将在全线合龙统一更新；本组自 669 起累计 +4，其余 +4 来自并行 PPTX/Sheet 流）。
- **unresolved_items**:
  - 截图栅格化对复杂外部字体/超长页面的保真度有限；无 DOM/canvas 环境返回显式错误而非白图。
  - 布局探针仅在画布已挂载（可见/保活）时可用；否则返回 `HOST_UNAVAILABLE`，SYS 需先 `ui.tabs.open` 或接受该降级。
  - SYS 侧 `layoutAuditProbe.ts` / `visualCapture.ts` 接线按红线未触碰，留给下一棒。
