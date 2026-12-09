/**
 * 契约二 · 渲染面契约（SurfaceRenderContract）与分页几何基元
 *
 * 依赖倒置（承接 A-AG-X-L-05 §6 / TERM-AG-036）：
 * 分页几何真源不再由具身层主动 import 具体编辑器实例（`getActiveEditor` / `paginationKey`）
 * 或依赖各格式私有 DOM 结构，而由各格式宿主（DOCX / PPTX / XLSX / HTML / PDF / 离屏）
 * 在自己的模块内注册 `SurfaceRenderContract`。具身层 L2/L3 只消费契约结果。
 *
 * 注册必须在**导入期同步完成**：`resolveDocumentPageGeometry` 是同步 API，
 * 被 `runLayoutAudit` 与 `captureVisualTarget` 同步调用，故不得改为异步 `import()`。
 */

import type { LayoutAuditReportV1 } from "./layoutAuditProbe";

export type PaginationSource =
  | "dom_page_nodes"
  | "pagination_plugin"
  | "virtual_page_slice";

/** 宿主渲染面类别。仅用于诊断与日志，不参与契约裁决。 */
export type SurfaceKind =
  | "docx"
  | "pptx"
  | "xlsx"
  | "html"
  | "markdown"
  | "pdf"
  | "dom-pages"
  | "flow";

export interface PageSlice {
  /** 1-based 页码 */
  pageIndex: number;
  /** 相对于文档容器顶部的 Y 偏移（px） */
  topOffsetPx: number;
  /** 本页真实或切片高度（px） */
  heightPx: number;
  /** 本页宽度（px） */
  widthPx: number;
  /** 若为独立 DOM 页面容器，指向该节点 */
  element: Element | null;
}

export interface DocumentPageGeometry {
  pageCount: number;
  paginationSource: PaginationSource;
  slices: PageSlice[];
  /** 顶层块 blockId -> 1-based 页码映射（供 L2 精确归属问题页码与孤行检测） */
  blockPageMap: Map<string, number>;
  /** 基准单页宽度（px，A4 默认 794） */
  paperWidthPx: number;
  /** 基准单页高度（px，A4 默认 1123） */
  paperHeightPx: number;
  /** 降级/局限性说明（供 SM-AG-05 识别非完整分页态） */
  degradedReasons: string[];
}

/** 契约解析入参。`root` 为 null 表示当前无可用渲染根。 */
export interface SurfaceResolveInput {
  root: ParentNode | null;
  relPath?: string | null;
  /** 仅当显式传入独立离屏根时跳过活跃编辑器宿主探测 */
  preferDomOnly?: boolean;
}

/** 单页可捕获目标。`dedicatedPage` 为 true 表示该元素本身即完整页面，无需再按 Y 偏移切片。 */
export interface SurfaceCaptureTarget {
  element: Element | null;
  dedicatedPage: boolean;
}

export interface SurfaceRenderContract {
  surfaceKind: SurfaceKind;
  /** 数值越大优先级越高；用于保持「独立页容器 > 编辑器分页 > 连续流切片」的既有裁决顺序 */
  priority: number;
  /**
   * 该宿主是否参与分页几何裁决（默认 true）。
   * Canvas 类宿主（XLSX）不提供分页切片，必须置 false，避免抢占连续流/编辑器分页的裁决。
   */
  supportsPagination?: boolean;
  /**
   * 可选：该宿主自有的 L2 审计实现（异步）。
   * 需要跨帧等待的宿主（HTML iframe 探针）或语义降级宿主（XLSX Canvas）在此收编，
   * 由桥接层统一按契约分发，不再写格式特判分支。
   */
  auditLayout?(
    input: SurfaceResolveInput,
    options?: { pageRange?: [number, number] | null },
  ): Promise<LayoutAuditReportV1>;
  /** 该宿主能否接管本次渲染根 */
  claims(input: SurfaceResolveInput): boolean;
  /** 返回该宿主的分页几何；无法接管时返回 null */
  getPageSlices(input: SurfaceResolveInput): DocumentPageGeometry | null;
  /** 返回指定页（1-based）的可捕获目标；无独立页概念时返回承载容器并置 dedicatedPage=false */
  getCaptureTarget(input: SurfaceResolveInput, pageIndex?: number): SurfaceCaptureTarget | null;
  /** 等待渲染就绪（下一帧稳定）。返回 true 表示由该宿主确认已 settle。 */
  waitRenderSettled(input: SurfaceResolveInput, options?: { timeoutMs?: number }): Promise<boolean>;
}

export const A4_ASPECT_RATIO = 1123 / 794; // ~1.41436
export const DEFAULT_A4_WIDTH_PX = 794;
export const DEFAULT_A4_HEIGHT_PX = 1123;

/**
 * 计算单页目标裁剪高度：严格遵循单页纸张宽高比（A4 ~1:1.414），
 * 绝不把多页连续流当作单页截出长图。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-012
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=PageGeometryInput | out=SinglePageHeightPx | does_not=own_decision
 */
export function computeSinglePageHeightPx(widthPx: number, preferredHeightPx?: number): number {
  const safeWidth = Math.max(200, Math.round(widthPx || DEFAULT_A4_WIDTH_PX));
  const proportionalA4 = Math.round(safeWidth * A4_ASPECT_RATIO);
  if (preferredHeightPx && preferredHeightPx > 0) {
    // 若编辑器分页方案给出了真实页高，按实际容器宽与标准纸宽比例缩放
    return Math.max(300, Math.min(Math.round(proportionalA4 * 1.15), Math.round(preferredHeightPx)));
  }
  return Math.max(300, Math.min(1300, proportionalA4));
}

/** 构造一个空的分页几何结果，保留既有降级原因常量。 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-013
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=NoInput | out=EmptyPageGeometry | does_not=own_decision
 */
export function emptyPageGeometry(degradedReason: string): DocumentPageGeometry {
  return {
    pageCount: 0,
    paginationSource: "virtual_page_slice",
    slices: [],
    blockPageMap: new Map<string, number>(),
    paperWidthPx: DEFAULT_A4_WIDTH_PX,
    paperHeightPx: DEFAULT_A4_HEIGHT_PX,
    degradedReasons: [degradedReason],
  };
}

/**
 * 等待浏览器完成下一帧绘制（双 rAF 合批）。
 * 无可等待环境（SSR / 测试无 rAF）时立即返回。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-019
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=NoInput | out=NextPaintElapsed | does_not=own_decision
 */
export function waitForNextPaint(timeoutMs?: number): Promise<void> {
  const paint =
    typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
      ? new Promise<void>((resolve) =>
          window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())),
        )
      : Promise.resolve();
  if (!timeoutMs || timeoutMs <= 0) return paint;
  const guard = new Promise<void>((resolve) => {
    if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
      window.setTimeout(resolve, timeoutMs);
    } else {
      resolve();
    }
  });
  return Promise.race([paint, guard]);
}

const contracts: SurfaceRenderContract[] = [];

/** 宿主注册自己的渲染面契约。同一 surfaceKind 重复注册时后者覆盖前者（便于测试热替换）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-017
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=SurfaceContract | out=RegisteredContractDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function registerSurfaceRenderContract(contract: SurfaceRenderContract): void {
  const existing = contracts.findIndex((c) => c.surfaceKind === contract.surfaceKind);
  if (existing >= 0) contracts.splice(existing, 1);
  contracts.push(contract);
}

/** 注销指定渲染面（测试与宿主卸载用）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-018
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=ContractId | out=ContractRemovedBoolean | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function unregisterSurfaceRenderContract(surfaceKind: SurfaceKind): void {
  const existing = contracts.findIndex((c) => c.surfaceKind === surfaceKind);
  if (existing >= 0) contracts.splice(existing, 1);
}

/** 当前已注册的渲染面契约快照（按优先级降序）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-011
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=NoInput | out=SurfaceRenderContractList | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function listSurfaceRenderContracts(): SurfaceRenderContract[] {
  return [...contracts].sort((a, b) => b.priority - a.priority);
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-007
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * term_ref: TERM-AG-036
 * boundary: in=SurfaceResolveInput(root,relPath,preferDomOnly) | out=SurfaceRenderContract(hostDeclaredPageSlices,captureTarget,renderSettled) | does_not=mutate_document_or_persist_state
 */
export function resolveSurfaceRenderContract(input: SurfaceResolveInput): SurfaceRenderContract | null {
  const ordered = [...contracts].sort((a, b) => b.priority - a.priority);
  for (const contract of ordered) {
    if (contract.supportsPagination === false) continue;
    if (contract.claims(input)) return contract;
  }
  return null;
}

/** 解析拥有 L2 审计能力的宿主契约（HTML 探针 / XLSX 降级等）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-008
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=SurfaceResolveInput | out=SurfaceRenderContract | does_not=own_decision
 */
export function resolveSurfaceAuditContract(
  input: SurfaceResolveInput,
): SurfaceRenderContract | null {
  const ordered = [...contracts].sort((a, b) => b.priority - a.priority);
  for (const contract of ordered) {
    if (typeof contract.auditLayout !== "function") continue;
    if (contract.claims(input)) return contract;
  }
  return null;
}

/** 按契约解析指定页的可捕获目标；无宿主接管时返回 null。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-009
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=SurfaceResolveInputAndPageIndex | out=SurfaceCaptureTarget | does_not=own_decision
 */
export function resolveSurfaceCaptureTarget(
  input: SurfaceResolveInput,
  pageIndex?: number,
): SurfaceCaptureTarget | null {
  const contract = resolveSurfaceRenderContract(input);
  if (!contract) return null;
  return contract.getCaptureTarget(input, pageIndex);
}

/**
 * 等待渲染面就绪。
 * 无宿主接管时仍执行一次通用下一帧等待（保证调用方不会因此少等一帧），并返回 false 以标示无宿主确认。
 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-RB-SYS-SYS-UI-BRIDGE-006
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=SurfaceResolveInputAndOptions | out=RenderSettledResult | does_not=own_capture_timing_policy
 */
export async function waitSurfaceRenderSettled(
  input: SurfaceResolveInput,
  options?: { timeoutMs?: number },
): Promise<boolean> {
  const contract = resolveSurfaceRenderContract(input);
  if (contract) return contract.waitRenderSettled(input, options);
  await waitForNextPaint(options?.timeoutMs);
  return false;
}
