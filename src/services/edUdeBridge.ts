import type { JSONContent } from "@tiptap/core";
import { paginationKey } from "../components/ed/extensions/Pagination";
import {
  createUniversalStateFromEditor,
  createUniversalStateFromV2Session,
  lintDocxUniversalState,
  normalizeFunctionPlotInput,
  projectBlocksWithDeltaStyle,
  projectDocumentOverview,
  projectLayoutGeometryFeedback,
  queryBlocks,
  querySpans,
  queryTableCells,
  runUdeTransactionOnEditor,
  runUdeTransactionOnV2Session,
  type BlockQueryFilter,
  type BlockQueryHit,
  type DeltaBlockProjection,
  type DocumentOverviewProjection,
  type DocxUniversalState,
  type LayoutGeometryMetrics,
  type ProjectBlocksOptions,
  type SpanQueryFilter,
  type SpanQueryHit,
  type TableCellQueryFilter,
  type TableCellQueryHit,
  type UdeCommitResult,
  type UdeDiagnosticError,
  type UdeLintReport,
  type UdeOperation,
  type UdeTransactionRequest,
} from "../docxUde";
import { rasterizeSvgToPngDataUrl } from "../components/ed/FunctionPlotDialog";
import { getDocxV2Revision, updateDocxV2PmDoc, withDocxV2AtomicRevision } from "../docxEngine/v2SessionStore";
import { syncSideDomainsToV2Session } from "../docxUde/adapters";
import { buildFunctionPlotSvg } from "./edFunctionPlot";
import { getActiveEditor, getActiveEditorBinding } from "./edLocate";
import { renderVisualAssetToDataUrl } from "./edVisualRender";
import { buildGeoMapSvg, normalizeGeoMapSpec } from "./edGeoMapRender";
import { mediaSrc } from "./prvService";

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-146, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-146
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-001
 * term_ref: TERM-ED-019, TERM-ED-021, TERM-ED-022
 * boundary: in=DocRelPathAndUdeQueryOrTransactionRequest | out=ActiveOrHeadlessSynchronizedUdeResult | does_not=write_disk_directly
 */

function resolveActiveEditorForPath(relPath: string) {
  const editor = getActiveEditor();
  const binding = getActiveEditorBinding();
  if (editor && !editor.isDestroyed && binding?.relPath === relPath) {
    return editor;
  }
  return null;
}

/**
 * 编辑器端统一 UDE 状态入口：
 * - 若 `relPath` 为当前活跃编辑器标签，直接包装实时 TipTap `EditorState`；
 * - 否则自动回落到零 DOM 的 `v2SessionStore` 无头会话，保证活跃态与无头态 100% 同构。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-QUERY-ED-ED-EDIT-387
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentRelPath | out=DocxUniversalStateOrNull | does_not=own_decision
 */
export function getEditorUdeState(relPath: string): DocxUniversalState | null {
  const active = resolveActiveEditorForPath(relPath);
  if (active) {
    return createUniversalStateFromEditor(active, getDocxV2Revision(relPath) || 1, relPath);
  }
  return createUniversalStateFromV2Session(relPath);
}

/**
 * 编辑器端统一 UDE 事务执行入口：
 * - 活跃文档：在 TipTap `EditorView` 上单事务原子提交（1 步可撤销），并同步更新 `v2SessionStore`；
 * - 无头/后台文档：直接在 `v2SessionStore` 上零 DOM 原子提交并同步非内容域覆写。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-471
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=RelPathAndUdeTransaction | out=UdeTransactionResult | effect=memory | does_not=own_db_truth
 */
export function executeEditorUdeTransaction(
  relPath: string,
  request: UdeTransactionRequest,
  explicitEditor?: import("@tiptap/core").Editor | null,
): UdeCommitResult {
  const active = (explicitEditor && !explicitEditor.isDestroyed ? explicitEditor : null)
    ?? resolveActiveEditorForPath(relPath);
  if (active) {
    const rev = getDocxV2Revision(relPath) || 1;
    return withDocxV2AtomicRevision(relPath, () => {
      const result = runUdeTransactionOnEditor(active, request, rev, relPath);
      if (result.ok && result.commitMode === "apply" && request.operations.length > 0) {
        updateDocxV2PmDoc(relPath, result.nextState.editorState.doc.toJSON() as JSONContent);
        if (result.affectedDomains.length > 0) {
          syncSideDomainsToV2Session(relPath, result.nextState.sideState, result.affectedDomains);
        }
      }
      return result;
    });
  }
  return runUdeTransactionOnV2Session(relPath, request);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-005-QUERY-ED-ED-EDIT-431
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RelPathAndBlockFilter | out=BlockSnapshotList | does_not=own_decision
 */
export function queryEditorDocxBlocks(relPath: string, filter?: BlockQueryFilter): BlockQueryHit[] {
  const state = getEditorUdeState(relPath);
  return state ? queryBlocks(state, filter) : [];
}

/**
 * @GOV
 * codes:    BR-ED-DATA-005-QUERY-ED-ED-EDIT-432
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RelPathAndSpanFilter | out=SpanQueryResult | does_not=own_decision
 */
export function queryEditorDocxSpans(relPath: string, filter: SpanQueryFilter): SpanQueryHit[] {
  const state = getEditorUdeState(relPath);
  return state ? querySpans(state, filter) : [];
}

/**
 * @GOV
 * codes:    BR-ED-DATA-005-QUERY-ED-ED-EDIT-433
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RelPathAndTableCellFilter | out=TableCellQueryResult | does_not=own_decision
 */
export function queryEditorDocxTableCells(relPath: string, filter: TableCellQueryFilter): TableCellQueryHit[] {
  const state = getEditorUdeState(relPath);
  return state ? queryTableCells(state, filter) : [];
}

/** 从活跃 TipTap 编辑器的 `PaginationExtension` 实时提取分页几何指标，打通 LayoutGeometryFeedback 与 Linter Rule 15 闭环。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-436
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=RelPath | out=LayoutGeometryMetrics | does_not=own_decision
 */
export function extractActiveEditorLayoutMetrics(relPath: string): LayoutGeometryMetrics | undefined {
  const active = resolveActiveEditorForPath(relPath);
  if (!active || !active.view?.dom) return undefined;
  const pag = paginationKey.getState(active.state);
  if (!pag?.enabled || pag.error) return undefined;
  const breaks = pag.plan?.breaks ?? [];
  const totalPages = Math.max(1, pag.plan?.pages?.length ?? (breaks.length + 1));
  const firstPage = pag.plan?.pages?.[0];
  const printableHeight = Math.max(
    120,
    firstPage ? firstPage.height - firstPage.top - firstPage.bottom : 1123 - 192,
  );
  const blockMetrics: LayoutGeometryMetrics["blockMetrics"] = {};
  const pageForPos = (pmPos: number): number => {
    let page = 1;
    for (const br of breaks) {
      if (pmPos >= br.pos) page += 1;
      else break;
    }
    return page;
  };
  let offset = 0;
  for (let i = 0; i < active.state.doc.childCount; i += 1) {
    const child = active.state.doc.child(i);
    const pos = offset;
    offset += child.nodeSize;
    const bid = typeof child.attrs?.blockId === "string" ? child.attrs.blockId : "";
    if (!bid) continue;
    const startPage = pageForPos(pos);
    const endPage = pageForPos(Math.max(pos, offset - 1));
    let heightPx = 0;
    try {
      const dom = active.view.nodeDOM(pos);
      if (dom instanceof HTMLElement) {
        heightPx = Math.round(dom.getBoundingClientRect().height);
      }
    } catch {
      // 忽略离屏/未挂载节点测高异常
    }
    blockMetrics[bid] = {
      page: startPage,
      heightPx,
      overflowsPage: heightPx > printableHeight,
      splitAcrossPages: endPage > startPage,
    };
  }
  return { totalPages, blockMetrics };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-005-QUERY-ED-ED-EDIT-434
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RelPathAndLayoutMetrics | out=DocxOverviewProjection | does_not=own_decision
 */
export function projectEditorDocxOverview(
  relPath: string,
  layoutMetrics?: LayoutGeometryMetrics,
): DocumentOverviewProjection | null {
  const state = getEditorUdeState(relPath);
  if (!state) return null;
  const effectiveMetrics = layoutMetrics ?? extractActiveEditorLayoutMetrics(relPath);
  return projectDocumentOverview(state, effectiveMetrics);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-005-QUERY-ED-ED-EDIT-435
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RelPathAndProjectOptions | out=DocxBlockProjection | does_not=own_decision
 */
export function projectEditorDocxBlocks(
  relPath: string,
  options?: ProjectBlocksOptions,
): DeltaBlockProjection[] {
  const state = getEditorUdeState(relPath);
  if (!state) return [];
  const effectiveOptions = options?.layoutMetrics
    ? options
    : { ...(options ?? {}), layoutMetrics: extractActiveEditorLayoutMetrics(relPath) };
  return projectBlocksWithDeltaStyle(state, effectiveOptions);
}

/**
 * 异步离屏预渲染 UDE 操作序列中的视觉生成对象（`object.insert_visual` 与 `block.insert` 的 `visualBlock`）：
 * - `abc`（五线谱）/ `mermaid` / `svg`：调用统一离屏渲染器生成 @2x 高清 PNG data URL；
 * - `functionPlot`（函数图像）：编译解析式生成坐标系 SVG 并栅格化为 @2x 高清 PNG data URL（无 Canvas 环境回落 SVG data URL）。
 * 若语法非法（如空谱面、非法函数式、违规 SVG），立即返回结构化 `UdeDiagnosticError` 供模型自纠偏。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-API-ED-ED-EDIT-360
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=UdeOperations | out=PreparedVisualOperations | does_not=own_decision
 */
export async function prepareUdeVisualOperations(
  operations: readonly UdeOperation[],
  relPath?: string,
): Promise<{ ok: true; operations: UdeOperation[]; hasVisuals: boolean } | { ok: false; error: UdeDiagnosticError }> {
  let hasVisuals = false;
  const nextOps: UdeOperation[] = [];

  const renderSingleVisual = async (
    kind: unknown,
    rawSpec: unknown,
    rawWidth: unknown,
    existingSrc: unknown,
  ): Promise<
    | { ok: true; renderedSrc: string; renderedWidth: number; renderedHeight?: number; fnPlotSpecJson?: string }
    | { ok: false; error: UdeDiagnosticError }
  > => {
    if (typeof existingSrc === "string" && existingSrc.startsWith("data:image/")) {
      const w = typeof rawWidth === "number" ? rawWidth : Number.parseFloat(String(rawWidth ?? "480")) || 480;
      return { ok: true, renderedSrc: existingSrc, renderedWidth: Math.round(w) };
    }
    const widthNum = typeof rawWidth === "number"
      ? rawWidth
      : (typeof rawWidth === "string" && rawWidth.trim() ? Number.parseFloat(rawWidth) : NaN);
    const targetWidth = Number.isFinite(widthNum) ? Math.max(120, Math.min(640, Math.round(widthNum))) : 480;

    if (kind === "functionPlot") {
      const normalized = normalizeFunctionPlotInput(rawSpec as string);
      if (!normalized.ok) return normalized;
      try {
        const targetHeight = Math.round(targetWidth * 0.72);
        const svg = buildFunctionPlotSvg({
          expressions: normalized.expressionsList,
          xMin: Number(normalized.canonical.xMin),
          xMax: Number(normalized.canonical.xMax),
          yMin: normalized.canonical.yMin.trim() === "" ? undefined : Number(normalized.canonical.yMin),
          yMax: normalized.canonical.yMax.trim() === "" ? undefined : Number(normalized.canonical.yMax),
          width: targetWidth,
          height: targetHeight,
          strokeColor: normalized.canonical.strokeColor,
          strokeWidth: normalized.canonical.strokeWidth,
          showGrid: normalized.canonical.showGrid,
          showLegend: Boolean(normalized.canonical.showLegend),
          equalAspect: Boolean(normalized.canonical.equalAspect),
          title: normalized.canonical.title,
        });
        const png = await rasterizeSvgToPngDataUrl(svg, targetWidth, targetHeight);
        const fallbackSvgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        return {
          ok: true,
          renderedSrc: png || fallbackSvgUrl,
          renderedWidth: targetWidth,
          renderedHeight: targetHeight,
          fnPlotSpecJson: JSON.stringify(normalized.canonical),
        };
      } catch (e) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: `函数图像渲染失败: ${(e as Error)?.message ?? String(e)}`,
            reason: "function_plot_render_failed",
          },
        };
      }
    }

    if (kind === "geoMap") {
      const normalized = normalizeGeoMapSpec(rawSpec);
      if (!normalized.ok) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: normalized.message,
            reason: "invalid_geo_map_spec",
          },
        };
      }
      try {
        const { svg, width: mapW, height: mapH } = buildGeoMapSvg(normalized.spec, targetWidth);
        const png = await rasterizeSvgToPngDataUrl(svg, mapW, mapH);
        const fallbackSvgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        return {
          ok: true,
          renderedSrc: png || fallbackSvgUrl,
          renderedWidth: mapW,
          renderedHeight: mapH,
        };
      } catch (e) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: `地理地图渲染失败: ${(e as Error)?.message ?? String(e)}`,
            reason: "geo_map_render_failed",
          },
        };
      }
    }

    if (kind === "abc" || kind === "mermaid" || kind === "svg") {
      if (typeof rawSpec !== "string" || !rawSpec.trim()) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: `${kind} 视觉对象必须提供非空源码字符串 spec`,
            reason: "empty_visual_spec",
          },
        };
      }
      try {
        const res = await renderVisualAssetToDataUrl(kind, rawSpec.trim(), { width: targetWidth });
        if (!res.ok) {
          return {
            ok: false,
            error: {
              code: "INVALID_OPERATION",
              message: `${kind} 离屏渲染失败: ${res.reason || "未知渲染错误"}`,
              reason: "visual_render_failed",
            },
          };
        }
        return {
          ok: true,
          renderedSrc: res.dataUrl,
          renderedWidth: res.width || targetWidth,
          renderedHeight: res.height || undefined,
        };
      } catch (e) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: `${kind} 离屏渲染失败: ${(e as Error)?.message ?? String(e)}`,
            reason: "visual_render_failed",
          },
        };
      }
    }

    return {
      ok: false,
      error: {
        code: "INVALID_OPERATION",
        message: `未知视觉对象类型 "${String(kind)}"，可选: abc, functionPlot, mermaid, svg, geoMap`,
        reason: "unsupported_visual_kind",
        availableValues: ["abc", "functionPlot", "mermaid", "svg", "geoMap"],
      },
    };
  };

  for (const op of operations) {
    if (op.op === "object.insert_visual") {
      hasVisuals = true;
      const rendered = await renderSingleVisual(op.kind, op.spec, op.width, op._renderedSrc);
      if (!rendered.ok) return rendered;
      nextOps.push({
        ...op,
        _renderedSrc: rendered.renderedSrc,
        _renderedWidth: rendered.renderedWidth,
        ...(rendered.renderedHeight ? { _renderedHeight: rendered.renderedHeight } : {}),
        ...(rendered.fnPlotSpecJson ? { _fnPlotSpecJson: rendered.fnPlotSpecJson } : {}),
      });
      continue;
    }
    if (op.op === "block.insert" && op.spec?.nodeType === "visualBlock") {
      hasVisuals = true;
      const rendered = await renderSingleVisual(op.spec.kind, op.spec.spec, op.spec.width, op.spec._renderedSrc);
      if (!rendered.ok) return rendered;
      nextOps.push({
        ...op,
        spec: {
          ...op.spec,
          _renderedSrc: rendered.renderedSrc,
          _renderedWidth: rendered.renderedWidth,
          ...(rendered.renderedHeight ? { _renderedHeight: rendered.renderedHeight } : {}),
          ...(rendered.fnPlotSpecJson ? { _fnPlotSpecJson: rendered.fnPlotSpecJson } : {}),
        },
      });
      continue;
    }
    if (op.op === "block.insert" && op.spec?.nodeType === "imageBlock") {
      const rawSrc = typeof op.spec.src === "string" ? op.spec.src.trim() : "";
      if (
        rawSrc &&
        !rawSrc.startsWith("data:") &&
        !/^https?:\/\//i.test(rawSrc) &&
        !rawSrc.startsWith("asset:") &&
        !rawSrc.startsWith("blob:")
      ) {
        try {
          const assetUrl = await mediaSrc(rawSrc);
          const resp = await fetch(assetUrl);
          if (!resp.ok) {
            return {
              ok: false,
              error: {
                code: "INVALID_OPERATION",
                message: `读取工作区图片失败（${rawSrc}，HTTP ${resp.status}）`,
                reason: "workspace_image_read_failed",
              },
            };
          }
          const blob = await resp.blob();
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? ""));
            reader.onerror = () => reject(new Error("FileReader failed"));
            reader.readAsDataURL(blob);
          });
          if (!dataUrl.startsWith("data:image/")) {
            return {
              ok: false,
              error: {
                code: "INVALID_OPERATION",
                message: `工作区文件 ${rawSrc} 不是受支持的图像格式`,
                reason: "workspace_image_invalid_mime",
              },
            };
          }
          hasVisuals = true;
          nextOps.push({
            ...op,
            spec: { ...op.spec, src: dataUrl },
          });
          continue;
        } catch (e) {
          return {
            ok: false,
            error: {
              code: "INVALID_OPERATION",
              message: `加载工作区图片 ${rawSrc} 失败: ${(e as Error)?.message ?? String(e)}`,
              reason: "workspace_image_load_failed",
            },
          };
        }
      }
    }
    if (op.op === "object.update" && op.attrs && typeof op.attrs === "object") {
      const rawAttrs = op.attrs as Record<string, unknown>;
      const hasVisualMutation =
        rawAttrs.visualSpec !== undefined
        || rawAttrs.spec !== undefined
        || rawAttrs.fnPlotSpecJson !== undefined
        || rawAttrs.visualKind !== undefined
        || rawAttrs.kind !== undefined
        || rawAttrs.width !== undefined;
      const explicitFreshSrc = typeof rawAttrs.src === "string" && rawAttrs.src.startsWith("data:image/");
      if (hasVisualMutation && !explicitFreshSrc) {
        const findExistingVisualAttrs = (): Record<string, unknown> | null => {
          if (!relPath) return null;
          const liveState = getEditorUdeState(relPath);
          if (!liveState?.editorState?.doc) return null;
          let matched: Record<string, unknown> | null = null;
          liveState.editorState.doc.descendants((node) => {
            if (matched) return false;
            if (
              node.attrs?.blockId === op.targetId
              || node.attrs?.binderImageId === op.targetId
              || node.attrs?.tableId === op.targetId
            ) {
              if (
                node.type.name === "paragraph"
                && node.childCount === 1
                && node.firstChild?.type.name === "image"
              ) {
                matched = (node.firstChild.attrs ?? {}) as Record<string, unknown>;
              } else {
                matched = (node.attrs ?? {}) as Record<string, unknown>;
              }
              return false;
            }
            return true;
          });
          return matched;
        };
        const existingAttrs = findExistingVisualAttrs();
        const effectiveKind =
          rawAttrs.visualKind
          ?? rawAttrs.kind
          ?? existingAttrs?.visualKind
          ?? ((rawAttrs.fnPlotSpecJson !== undefined || existingAttrs?.fnPlotSpecJson) ? "functionPlot" : undefined);
        const isRenderableKind =
          effectiveKind === "geoMap"
          || effectiveKind === "abc"
          || effectiveKind === "mermaid"
          || effectiveKind === "svg"
          || effectiveKind === "functionPlot";
        if (isRenderableKind) {
          const effectiveSpec =
            effectiveKind === "functionPlot"
              ? (rawAttrs.fnPlotSpecJson ?? rawAttrs.visualSpec ?? rawAttrs.spec ?? existingAttrs?.fnPlotSpecJson ?? existingAttrs?.visualSpec)
              : (rawAttrs.visualSpec ?? rawAttrs.spec ?? existingAttrs?.visualSpec);
          if (effectiveSpec !== undefined && effectiveSpec !== null) {
            const effectiveWidth = rawAttrs.width ?? existingAttrs?.width;
            const rendered = await renderSingleVisual(effectiveKind, effectiveSpec, effectiveWidth, undefined);
            if (!rendered.ok) return rendered;
            hasVisuals = true;
            const nextAttrs: Record<string, unknown> = { ...rawAttrs };
            delete nextAttrs.spec;
            delete nextAttrs.kind;
            nextAttrs.src = rendered.renderedSrc;
            nextAttrs.width = rendered.renderedWidth;
            if (rendered.renderedHeight) nextAttrs.height = rendered.renderedHeight;
            nextAttrs.visualKind = effectiveKind;
            if (effectiveKind === "functionPlot" && rendered.fnPlotSpecJson) {
              nextAttrs.fnPlotSpecJson = rendered.fnPlotSpecJson;
            } else {
              nextAttrs.visualSpec = typeof effectiveSpec === "string"
                ? effectiveSpec
                : JSON.stringify(effectiveSpec);
            }
            nextOps.push({
              ...op,
              attrs: nextAttrs,
            });
            continue;
          }
        }
      }
    }
    nextOps.push(op);
  }

  return { ok: true, operations: nextOps, hasVisuals };
}

/** 编辑器端统一 DOCX 2.0 15 规则 Linter 入口（支持可选的分页几何反馈联动）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-QUERY-ED-ED-EDIT-437
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=RelPathAndLayoutMetrics | out=DocxLintResult | does_not=own_decision
 */
export function lintEditorDocx(
  relPath: string,
  layoutMetrics?: LayoutGeometryMetrics,
): UdeLintReport | null {
  const state = getEditorUdeState(relPath);
  if (!state) return null;
  const effectiveMetrics = layoutMetrics ?? extractActiveEditorLayoutMetrics(relPath);
  const feedback = effectiveMetrics ? projectLayoutGeometryFeedback(state, effectiveMetrics) : undefined;
  return lintDocxUniversalState(state, feedback);
}
