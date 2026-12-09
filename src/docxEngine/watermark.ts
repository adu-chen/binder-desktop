import { escapeXmlAttr } from './xml-utils'
import type { WatermarkStyle } from '../services/docService'

/**
 * Text watermark support. Word implements watermarks as a VML shape with a
 * v:textpath inside the page header; the shape floats behind the body text
 * on every page that uses that header.
 */

/** namespaces the header part root needs when it carries a VML watermark */
export const WATERMARK_NS =
  ' xmlns:v="urn:schemas-microsoft-com:vml"' +
  ' xmlns:o="urn:schemas-microsoft-com:office:office"' +
  ' xmlns:w10="urn:schemas-microsoft-com:office:word"'

const WATERMARK_SIZE_PT: Record<'sm' | 'md' | 'lg', { w: number; h: number }> = {
  sm: { w: 320, h: 80 },
  md: { w: 468, h: 117 },
  lg: { w: 560, h: 140 },
}

function normalizeVmlColor(raw: string): string {
  const trimmed = raw.trim()
  if (/^silver$/i.test(trimmed)) return '#C0C0C0'
  if (/^gr[ae]y$/i.test(trimmed)) return '#808080'
  return trimmed
}

/** read the watermark text from a header part; null when it has none */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-495
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=HeaderXmlFragment | out=WatermarkTextOrNull | does_not=own_decision
 */
export function readWatermarkText(headerXml: string): string | null {
  if (!headerXml.includes('<v:textpath')) return null
  const m = /<v:textpath[^>]*\bstring="([^"]*)"/.exec(headerXml)
  if (!m) return null
  const text = m[1]
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
  return text || null
}

/** read watermark style attributes from a header part; null when no VML watermark or default */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-494
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=HeaderXmlFragment | out=WatermarkStyleOrNull | does_not=own_decision
 */
export function readWatermarkStyle(headerXml: string): WatermarkStyle | null {
  const tpMatch = /<v:textpath\b(?=[^>]*\bstring=)([^>]*)>/.exec(headerXml)
  if (!tpMatch) return null
  const style: WatermarkStyle = {}

  const tpStyle = (/\bstyle="([^"]*)"/.exec(tpMatch[1])?.[1] ?? '').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  const ffMatch = /font-family:\s*([^;]+)/i.exec(tpStyle)
  if (ffMatch) {
    const cleaned = ffMatch[1].replace(/["']/g, '').trim()
    if (cleaned) style.fontFamily = cleaned
  }

  const beforeTp = headerXml.slice(0, tpMatch.index)
  const shapeIdx = beforeTp.lastIndexOf('<v:shape')
  if (shapeIdx >= 0) {
    const shapeOpen = /<v:shape\b([^>]*)>/.exec(headerXml.slice(shapeIdx))?.[1] ?? ''
    const fillColor = /\bfillcolor="([^"]*)"/.exec(shapeOpen)?.[1]
    if (fillColor?.trim()) style.color = normalizeVmlColor(fillColor)

    const shapeStyle = /\bstyle="([^"]*)"/.exec(shapeOpen)?.[1] ?? ''
    const rotRaw = /(?:^|;)\s*rotation:\s*([-+]?\d+(?:\.\d+)?)/i.exec(shapeStyle)?.[1]
    if (rotRaw !== undefined) {
      const deg = Math.round(Number(rotRaw))
      if (Number.isFinite(deg)) {
        const norm = ((deg % 360) + 360) % 360
        style.rotation = norm > 180 ? norm - 360 : norm
      }
    }
    const widthRaw = /(?:^|;)\s*width:\s*(\d+(?:\.\d+)?)pt/i.exec(shapeStyle)?.[1]
    if (widthRaw !== undefined) {
      const wPt = Number(widthRaw)
      if (Number.isFinite(wPt) && wPt > 0) {
        style.size = wPt < 360 ? 'sm' : wPt > 520 ? 'lg' : 'md'
      }
    }

    const shapeBody = headerXml.slice(shapeIdx, tpMatch.index)
    const opacityRaw = /<v:fill\b[^>]*\bopacity="([^"]*)"/.exec(shapeBody)?.[1]?.trim()
    if (opacityRaw) {
      const val = opacityRaw.endsWith('%')
        ? Number.parseFloat(opacityRaw) / 100
        : Number.parseFloat(opacityRaw)
      if (Number.isFinite(val) && val > 0) {
        style.opacity = Math.min(1, Math.max(0.05, Number(val.toFixed(2))))
      }
    }
  }

  return Object.keys(style).length > 0 ? style : null
}

/**
 * The diagonal gray text watermark paragraph Word generates (shapetype 136 =
 * text-on-path). Lives as the first paragraph of the header part.
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-493
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=WatermarkTextAndStyle | out=WatermarkParagraphXml | does_not=own_decision
 */
export function watermarkParagraphXml(text: string, wmStyle?: WatermarkStyle | null): string {
  const sizeKey = wmStyle?.size === 'sm' || wmStyle?.size === 'lg' ? wmStyle.size : 'md'
  const dim = WATERMARK_SIZE_PT[sizeKey]
  const rawRot = typeof wmStyle?.rotation === 'number' && Number.isFinite(wmStyle.rotation) ? Math.round(wmStyle.rotation) : -45
  const vmlRot = ((rawRot % 360) + 360) % 360
  const fillColor = wmStyle?.color?.trim() || '#CBD5E1'
  const opacity = typeof wmStyle?.opacity === 'number' && Number.isFinite(wmStyle.opacity)
    ? Math.min(1, Math.max(0.05, wmStyle.opacity))
    : 0.38
  const fontFamily = wmStyle?.fontFamily?.trim() || 'PingFang SC'

  const shape =
    '<v:shape id="PowerPlusWaterMarkObject1" o:spid="_x0000_s2049" type="#_x0000_t136"' +
    ' style="position:absolute;left:0;text-align:left;margin-left:0;margin-top:0;' +
    `width:${dim.w}pt;height:${dim.h}pt;rotation:${vmlRot};z-index:-251656192;` +
    'mso-position-horizontal:center;mso-position-horizontal-relative:margin;' +
    'mso-position-vertical:center;mso-position-vertical-relative:margin"' +
    ` o:allowincell="f" fillcolor="${escapeXmlAttr(fillColor)}" stroked="f">` +
    `<v:fill opacity="${opacity}"/>` +
    `<v:textpath style="font-family:&quot;${escapeXmlAttr(fontFamily)}&quot;;font-size:1pt" string="${escapeXmlAttr(text)}"/>` +
    '</v:shape>'
  const shapetype =
    '<v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800"' +
    ' path="m@7,l@8,m@5,21600l@6,21600e">' +
    '<v:formulas>' +
    '<v:f eqn="sum #0 0 10800"/><v:f eqn="prod #0 2 1"/><v:f eqn="sum 21600 0 @1"/>' +
    '<v:f eqn="sum 0 0 @2"/><v:f eqn="sum 21600 0 @3"/><v:f eqn="if @0 @3 0"/>' +
    '<v:f eqn="if @0 21600 @1"/><v:f eqn="if @0 0 @2"/><v:f eqn="if @0 @4 21600"/>' +
    '<v:f eqn="mid @5 @6"/><v:f eqn="mid @8 @5"/><v:f eqn="mid @7 @8"/>' +
    '<v:f eqn="mid @6 @7"/><v:f eqn="sum @6 0 @5"/>' +
    '</v:formulas>' +
    '<v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800"' +
    ' o:connectangles="270,180,90,0"/>' +
    '<v:textpath on="t" fitshape="t"/>' +
    '<v:handles><v:h position="#0,bottomRight" xrange="6629,14971"/></v:handles>' +
    '<o:lock v:ext="edit" text="t" shapetype="t"/>' +
    '</v:shapetype>'
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:pict>${shapetype}${shape}</w:pict></w:r></w:p>`
}

/** 在 header XML 中更新、插入或移除水印段落，保留其余页眉内容不变。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-492
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=HeaderXmlAndWatermarkText | out=PatchedHeaderXml | does_not=own_decision
 */
export function patchWatermarkInHeaderXml(
  headerXml: string | null,
  watermark: string | null,
  wmStyle?: WatermarkStyle | null,
): string {
  const cleanText = watermark?.trim() || ''
  if (!headerXml) {
    const body = cleanText ? watermarkParagraphXml(cleanText, wmStyle) : '<w:p/>'
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"${WATERMARK_NS}>` +
      body +
      '</w:hdr>'
    )
  }

  let xml = headerXml
  if (cleanText) {
    if (!xml.includes('xmlns:v=')) {
      xml = xml.replace('<w:hdr', `<w:hdr xmlns:v="urn:schemas-microsoft-com:vml"`)
    }
    if (!xml.includes('xmlns:o=')) {
      xml = xml.replace('<w:hdr', `<w:hdr xmlns:o="urn:schemas-microsoft-com:office:office"`)
    }
  }

  const wmParaRe = /<w:p\b[^>]*>(?:(?!<\/w:p>).)*?<v:textpath\b[\s\S]*?<\/w:p>/
  if (wmParaRe.test(xml)) {
    return xml.replace(wmParaRe, cleanText ? watermarkParagraphXml(cleanText, wmStyle) : '')
  }

  if (!cleanText) return xml
  const hdrOpen = /<w:hdr\b[^>]*>/.exec(xml)
  if (!hdrOpen) return xml
  const insertAt = hdrOpen.index + hdrOpen[0].length
  return xml.slice(0, insertAt) + watermarkParagraphXml(cleanText, wmStyle) + xml.slice(insertAt)
}
