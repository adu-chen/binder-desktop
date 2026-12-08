# Issue Trace — SYS-VISUAL-PROBE-PPTX-HTML-01

- **task_id**: `SYS-VISUAL-PROBE-PPTX-HTML-01`
- **task_type**: `CODE_CHANGE`
- **owner_module**: `SYS`
- **depends_on**: `2dc52a2a`（HTML 3.1 `requestActiveHtmlLayoutProbe` / `requestActiveHtmlVisualCapture`）与 `ED-PPTX-PPT3-1-PROBE-OUTLINE-PCG-01`（PPTX DOM `data-pptx-stage` / `data-slide-index` / `data-pptx-object`）

## 变更摘要

1. `src/services/surfaces/domPrimitives.ts` + `src/services/surfaces/domPageNodesSurface.ts`
   - `PAGE_NODE_SELECTOR` 纳入 `[data-pptx-stage='true']`；`dom-pages` 宿主消费 `data-slide-index` 作为真实 1-based 页码，使 `layoutAuditProbe` 与 `visualCapture` 自动识别 PPTX 编辑器与预览器的每页实体容器。
2. `src/services/layoutAuditProbe.ts`
   - `resolveElementId` 优先读取 `data-pptx-object`，确保 PPTX 越界/重叠报告返回真实 `shapeId`。
   - 新增 `buildLayoutAuditReportFromHtmlProbe`，将 `HtmlProbeReportV2`（溢出节点/断图/重叠对/运行时报错/空态）标准映射为 `LayoutAuditReportV1`。
3. `src/services/visualCapture.ts`
   - `captureVisualTarget` 对 `.html`/`.htm` 页面目标优先经 `requestActiveHtmlVisualCapture` 捕获受控冻结快照 PNG（彻底避免跨源 iframe 截白框），失败或无会话时优雅回退 DOM 路径。
4. `src/services/uiAgentBridge.ts`
   - `audit_layout` 对 `.html`/`.htm` 目标经 `requestActiveHtmlLayoutProbe` 穿透 iframe 回传真实布局与运行态体检；`capture_visual` 自动打开等待选择器纳入 `[data-pptx-stage="true"]` 与 `[data-html-canvas-stage="true"]`。
5. `src/services/systemRuntime.test.ts`
   - 在既有 `runLayoutAudit` 用例中补充 PPTX `[data-pptx-stage="true"][data-slide-index="2"]` + `[data-pptx-object="shape-42"]` 与 `buildLayoutAuditReportFromHtmlProbe` 回归断言（保持 SYS 用例基线 102 不漂移）。
6. `scripts/test_governance.test.mjs` + PCG 共享注册表与 3 份派生报告
   - 同步 ED 前端测试总数基线 `669 → 677`（`+4` HTML `750cf38e`+`2dc52a2a`、`+4` PPTX `ED-PPTX-PPT2-4`）；随本合龙包统一入库 HTML 3.1 + PPTX 3.1 共同扩充的 `.governance/product-capability-registry.json`（34 变体）及 `docs/00_core/generated/product-capability-*`。
