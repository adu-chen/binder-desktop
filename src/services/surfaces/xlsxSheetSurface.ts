/**
 * 宿主契约 · XLSX 工作表（Canvas 渲染面）
 *
 * EMB-2-1（P1-2）：把此前散落在桥接层/探针层的 XLSX 特殊判断收编为契约。
 * XLSX 由 Canvas 绘制，通用 DOM 块扫描必然命中 0 节点，因此本宿主：
 * 1. `supportsPagination=false`，不参与分页几何裁决（避免抢占连续流兜底）；
 * 2. 通过 `auditLayout` 产出带 `FORMAT_CANVAS_REQUIRES_XLSX_LINT` 的诚实降级报告，
 *    统一引导模型改调 `xlsx_lint` / `xlsx_inspect`，绝不返回无标记的空绿。
 */

import { buildXlsxDegradedLayoutReport } from "../layoutAuditProbe";
import {
  waitForNextPaint,
  type DocumentPageGeometry,
  type SurfaceCaptureTarget,
  type SurfaceRenderContract,
  type SurfaceResolveInput,
} from "../surfaceRenderContract";

const XLSX_EXT_RE = /\.(?:xlsx|xlsm|xlsb)$/i;

function isXlsxTarget(input: SurfaceResolveInput): boolean {
  return Boolean(input.relPath && XLSX_EXT_RE.test(input.relPath.trim()));
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-018
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=NoInput | out=XlsxSheetSurfaceContract | does_not=own_decision
 */
export function createXlsxSheetSurfaceContract(): SurfaceRenderContract {
  return {
    surfaceKind: "xlsx",
    priority: 400,
    supportsPagination: false,

    claims(input: SurfaceResolveInput): boolean {
      if (isXlsxTarget(input)) return true;
      // 未声明路径时，只有明确的表格画布根才接管（stub 用于预览宿主）。
      return Boolean(
        input.root instanceof Element &&
          (input.root.classList.contains("ed-canvas") || input.root.classList.contains("sheet-canvas-host")),
      );
    },

    getPageSlices(_input: SurfaceResolveInput): DocumentPageGeometry | null {
      // 不参与分页裁决。
      return null;
    },

    getCaptureTarget(input: SurfaceResolveInput): SurfaceCaptureTarget | null {
      if (input.root instanceof Element) {
        const canvas =
          input.root.tagName === "CANVAS"
            ? input.root
            : input.root.querySelector("canvas");
        return { element: canvas ?? input.root, dedicatedPage: false };
      }
      return null;
    },

    async waitRenderSettled(_input: SurfaceResolveInput, options?: { timeoutMs?: number }): Promise<boolean> {
      await waitForNextPaint(options?.timeoutMs);
      return true;
    },

    async auditLayout(input: SurfaceResolveInput) {
      return buildXlsxDegradedLayoutReport(input.relPath ?? null);
    },
  };
}
