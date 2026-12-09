/**
 * 宿主契约 · HTML 画布（零信任沙箱 + iframe 探针）
 *
 * EMB-2-1（P1-2）：把此前桥接层里的 `.html/.htm` 特判收编为契约。
 * HTML 的真实排版在沙箱 iframe 内，父窗口 DOM 只有外壳，必须经跨帧探针采集；
 * 探针不可用时回退到外壳扫描并显式追加降级原因，绝不静默给绿。
 */

import { requestActiveHtmlLayoutProbe } from "../../htmlUde/sessionStore";
import { buildLayoutAuditReportFromHtmlProbe, runLayoutAudit } from "../layoutAuditProbe";
import {
  waitForNextPaint,
  type DocumentPageGeometry,
  type SurfaceCaptureTarget,
  type SurfaceRenderContract,
  type SurfaceResolveInput,
} from "../surfaceRenderContract";

const HTML_EXT_RE = /\.html?$/i;
const HTML_STAGE_SELECTOR = "[data-html-canvas-stage='true']";

function isHtmlTarget(input: SurfaceResolveInput): boolean {
  return Boolean(input.relPath && HTML_EXT_RE.test(input.relPath.trim()));
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-017
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=NoInput | out=HtmlCanvasSurfaceContract | does_not=own_decision
 */
export function createHtmlCanvasSurfaceContract(): SurfaceRenderContract {
  return {
    surfaceKind: "html",
    priority: 450,
    supportsPagination: false,

    claims(input: SurfaceResolveInput): boolean {
      if (isHtmlTarget(input)) return true;
      return Boolean(
        input.root instanceof Element && input.root.querySelector(HTML_STAGE_SELECTOR),
      );
    },

    getPageSlices(_input: SurfaceResolveInput): DocumentPageGeometry | null {
      return null;
    },

    getCaptureTarget(input: SurfaceResolveInput): SurfaceCaptureTarget | null {
      if (!(input.root instanceof Element)) return null;
      const stage = input.root.closest(HTML_STAGE_SELECTOR) ?? input.root.querySelector(HTML_STAGE_SELECTOR);
      const element = stage ?? input.root;
      return { element, dedicatedPage: false };
    },

    async waitRenderSettled(_input: SurfaceResolveInput, options?: { timeoutMs?: number }): Promise<boolean> {
      await waitForNextPaint(options?.timeoutMs);
      return true;
    },

    async auditLayout(input: SurfaceResolveInput, options?: { pageRange?: [number, number] | null }) {
      const relPath = (input.relPath ?? "").trim();
      const probe = await requestActiveHtmlLayoutProbe(relPath, 4000).catch(() => ({
        ok: false as const,
        error: "HTML_PROBE_REQUEST_FAILED",
      }));
      if (probe.ok && probe.report) {
        return buildLayoutAuditReportFromHtmlProbe(relPath, probe.report, Boolean(probe.stale));
      }
      const fallback = runLayoutAudit({ relPath: relPath || null, pageRange: options?.pageRange ?? null });
      if (probe.error && !fallback.degradedReasons.includes(probe.error)) {
        fallback.degradedReasons.push(probe.error);
      }
      return fallback;
    },
  };
}
