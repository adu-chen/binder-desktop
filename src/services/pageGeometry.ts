/**
 * 契约二 · 统一文档分页几何真源（门面）
 *
 * 本模块已由「主动读取具体编辑器与私有 DOM」改为「消费宿主注册的渲染面契约」
 * （依赖倒置，AG-EMB-01 / A-AG-X-L-05 §6）：
 * 不再 import `getActiveEditor` / `paginationKey`，也不再硬编码任何格式类选择器。
 *
 * 分页真源的三种来源现由各宿主契约自行声明（见 `./surfaces`）：
 * 1. 存在独立页面容器节点（`.doc-page` / `.docx-page` / `.pptx-slide-canvas` / `[data-page-index]`）
 *    → `dom_page_nodes`（`domPageNodesSurface`）
 * 2. DOCX/BDocx 编辑器已启用 `PaginationExtension` 且目标一致
 *    → `pagination_plugin`（`docxSurface`，与 `edUdeBridge.ts` 共享同一真源 `paginationKey`）
 * 3. 离屏宿主 / Markdown / HTML / 未启用分页插件
 *    → `virtual_page_slice`（`flowSliceSurface`，识别 `coverPage`、`[data-page-break="before"]` 与 A4 单页比例切片）
 *
 * 裁决顺序由各契约的 `priority` 决定：dom-pages(300) > docx(200) > flow(100)。
 */

import { ensureBuiltinSurfaceContracts } from "./surfaces";
import {
  emptyPageGeometry,
  resolveSurfaceRenderContract,
  type DocumentPageGeometry,
  type SurfaceResolveInput,
} from "./surfaceRenderContract";

export type {
  DocumentPageGeometry,
  PageSlice,
  PaginationSource,
  SurfaceCaptureTarget,
  SurfaceKind,
  SurfaceRenderContract,
  SurfaceResolveInput,
} from "./surfaceRenderContract";

export {
  A4_ASPECT_RATIO,
  DEFAULT_A4_HEIGHT_PX,
  DEFAULT_A4_WIDTH_PX,
  computeSinglePageHeightPx,
} from "./surfaceRenderContract";

/**
 * 解析文档的统一分页几何真源。
 *
 * 保持同步 API（被 `runLayoutAudit` 与 `captureVisualTarget` 同步调用），
 * 因此宿主契约必须在导入期完成注册。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-011
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=DocumentLayoutMetadata | out=ResolvedPageGeometry | does_not=own_decision
 */
export function resolveDocumentPageGeometry(options?: {
  relPath?: string | null;
  root?: ParentNode | null;
  /** 仅当显式传入独立离屏根时跳过活跃编辑器状态查询 */
  preferDomOnly?: boolean;
}): DocumentPageGeometry {
  ensureBuiltinSurfaceContracts();

  const root: ParentNode | null =
    options?.root ?? (typeof document !== "undefined" ? document : null);

  if (!root) return emptyPageGeometry("NO_RENDER_ROOT");

  const input: SurfaceResolveInput = {
    root,
    relPath: options?.relPath ?? null,
    preferDomOnly: options?.preferDomOnly === true,
  };

  const contract = resolveSurfaceRenderContract(input);
  if (!contract) return emptyPageGeometry("NO_CONTENT_CONTAINER");

  return contract.getPageSlices(input) ?? emptyPageGeometry("NO_CONTENT_CONTAINER");
}
