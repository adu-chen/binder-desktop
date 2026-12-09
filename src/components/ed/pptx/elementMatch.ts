import type { SlideElement } from "../../../pptxEngine";
import type { SlideObjectProjection } from "../../../services/docServicePptx";

function extractXmlShapeId(el: SlideElement): string | null {
  const xml = el.anchor?.originalXml;
  if (!xml) return null;
  const m = /\bcNvPr\b[^>]*\bid="([^"]+)"/.exec(xml);
  return m?.[1] ?? null;
}

function isKindCompatible(el: SlideElement, objKind: string): boolean {
  if (objKind === "chart") return el.type === "chart";
  if (objKind === "table") return el.type === "table";
  if (objKind === "picture") return el.type === "picture";
  if (objKind === "title" || objKind === "textbox" || objKind === "shape") {
    return el.type === "text" || el.type === "shape";
  }
  return true;
}

function flattenElements(elements: SlideElement[]): SlideElement[] {
  const out: SlideElement[] = [];
  for (const el of elements) {
    out.push(el);
    if (el.type === "group" && "children" in el && Array.isArray(el.children)) {
      out.push(...flattenElements(el.children));
    }
  }
  return out;
}

/**
 * 统一跨端对象匹配器（Rust `SlideObjectProjection` ↔ 前端 `pptx-parser` `SlideElement`）：
 * 1. 直接匹配 `el.id === shapeId`（兼容前端合成 ID）；
 * 2. 解析 `el.anchor.originalXml` 中的 OOXML `<p:cNvPr id="..."/>` 精确匹配 Rust `shapeId`；
 * 3. 兜底按同类型 + EMU 几何包围盒最接近匹配（兼容嵌套 `<p:grpSp>` 仿射变换与图/表对象）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-416
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideElementsAndTarget | out=MatchingSlideElementOrNull | does_not=own_decision
 */
export function findMatchingSlideElement(
  elements: SlideElement[],
  obj: SlideObjectProjection,
): SlideElement | null {
  const all = flattenElements(elements);
  const sid = obj.refId.shapeId;

  // Pass 1: exact parser id match
  for (const el of all) {
    if (el.id === sid && isKindCompatible(el, obj.refId.kind)) return el;
  }
  // Pass 2: OOXML cNvPr@id inside anchor.originalXml
  for (const el of all) {
    if (isKindCompatible(el, obj.refId.kind) && extractXmlShapeId(el) === sid) {
      return el;
    }
  }
  // Pass 3: closest compatible bounding box within 25,000 EMU (~2.6px)
  let best: SlideElement | null = null;
  let bestDist = 25_000 * 4;
  for (const el of all) {
    if (!isKindCompatible(el, obj.refId.kind)) continue;
    const o = el.transform?.offset;
    if (!o) continue;
    const dist =
      Math.abs(o.x - obj.x) +
      Math.abs(o.y - obj.y) +
      Math.abs(o.cx - obj.cx) +
      Math.abs(o.cy - obj.cy);
    if (dist < bestDist) {
      bestDist = dist;
      best = el;
    }
  }
  return best;
}
