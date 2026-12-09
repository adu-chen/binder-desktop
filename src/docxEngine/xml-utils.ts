import { XMLParser } from 'fast-xml-parser'

/** preserveOrder node shape from fast-xml-parser */
export type XNode = Record<string, unknown>

const parserOptions = {
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
} as const

export const xmlParser = new XMLParser(parserOptions)

/**
 * Table XML only: deep nesting is legitimate there (POI stress files nest 5000 table
 * levels). The pinned parser release does not expose maxNestedTags; callers must
 * cap their own recursion when walking the result.
 */
export const deepXmlParser = new XMLParser(parserOptions)

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-335
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNode | out=PreservedOrderElementNameOrUndefined | does_not=own_decision
 */
export function nameOf(node: XNode): string | undefined {
  return Object.keys(node).find((k) => k !== ':@' && k !== '#text')
}

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-336
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNode | out=ChildXNodeList | does_not=own_decision
 */
export function childrenOf(node: XNode): XNode[] {
  const name = nameOf(node)
  if (!name) return []
  const value = node[name]
  return Array.isArray(value) ? (value as XNode[]) : []
}

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-337
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNode | out=NodeAttributeMap | does_not=own_decision
 */
export function attrsOf(node: XNode): Record<string, string> {
  return (node[':@'] as Record<string, string>) ?? {}
}

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-338
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNode | out=ConcatenatedTextContent | does_not=own_decision
 */
export function textOf(node: XNode): string {
  let out = ''
  for (const child of childrenOf(node)) {
    if ('#text' in child) out += String(child['#text'])
    else out += textOf(child)
  }
  return out
}

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-339
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNodeAndElementName | out=FirstMatchingChildXNodeOrUndefined | does_not=own_decision
 */
export function findChild(node: XNode, name: string): XNode | undefined {
  return childrenOf(node).find((c) => nameOf(c) === name)
}

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-340
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNodeAndElementName | out=MatchingChildXNodeList | does_not=own_decision
 */
export function findChildren(node: XNode, name: string): XNode[] {
  return childrenOf(node).filter((c) => nameOf(c) === name)
}

/**
 * Direct children with `name`, looking through w:sdt → w:sdtContent wrappers
 * (nested sdt included). Structured document tags may wrap table rows, cells
 * or paragraphs at any level; for display purposes the wrapper is transparent
 * (research-report templates wrap every field in an sdt).
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-341
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNodeAndSdtWrapper | out=ChildrenFlattenedThroughSdtWrappers | does_not=own_decision
 */
export function childrenThroughSdt(node: XNode, name: string | readonly string[]): XNode[] {
  const names = Array.isArray(name) ? (name as readonly string[]) : [name as string]
  const out: XNode[] = []
  const visit = (n: XNode): void => {
    for (const child of childrenOf(n)) {
      const cn = nameOf(child)
      if (cn !== undefined && names.includes(cn)) out.push(child)
      else if (cn === 'w:sdt') {
        const content = findChild(child, 'w:sdtContent')
        if (content) visit(content)
      }
    }
  }
  visit(node)
  return out
}

/** OOXML boolean property: present => true unless w:val says otherwise */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-342
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodeParentAndPropertyName | out=OnOffPropertyBoolean | does_not=own_decision
 */
export function boolProp(parent: XNode, name: string): boolean {
  const child = findChild(parent, name)
  if (!child) return false
  const val = attrsOf(child)['w:val']
  if (val === undefined) return true
  return !['0', 'false', 'none', 'off'].includes(val.toLowerCase())
}

/**
 * w:u is NOT an OOXML boolean (CT_OnOff) — it is CT_Underline, where the
 * underline pattern lives entirely in w:val. A <w:u> with no w:val (e.g.
 * `<w:u w:color="415461"/>` as emitted by Pages/LibreOffice) means no
 * underline, matching how Word renders it.
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-343
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodeRunPropertiesParent | out=UnderlinePropertyPresence | does_not=own_decision
 */
export function underlineProp(parent: XNode): boolean {
  const child = findChild(parent, 'w:u')
  if (!child) return false
  const val = attrsOf(child)['w:val']
  return val !== undefined && val !== 'none'
}

/**
 * XNode → XML text (attribute order = parse order, empty elements self-close). Semantic
 * fidelity, not byte fidelity: used to store parse-tree fragments (e.g. a run's rPr) as
 * writable source slices.
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-344
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=XNodePreserveOrderNode | out=SerializedXmlFragment | does_not=own_decision
 */
export function serializeXNode(node: XNode): string {
  if ('#text' in node) return escapeXmlText(String(node['#text']))
  const name = nameOf(node)
  if (!name) return ''
  const attrs = Object.entries(attrsOf(node))
    .map(([k, v]) => ` ${k}="${escapeXmlAttr(String(v))}"`)
    .join('')
  const inner = childrenOf(node).map(serializeXNode).join('')
  return inner === '' ? `<${name}${attrs}/>` : `<${name}${attrs}>${inner}</${name}>`
}

// Control characters outside \t \n \r are illegal in XML 1.0 even when escaped
// eslint-disable-next-line no-control-regex
const ILLEGAL_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-345
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=RawXmlTextContent | out=XmlEscapedText | does_not=own_decision
 */
export function escapeXmlText(text: string): string {
  return text
    .replace(ILLEGAL_XML_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-346
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=RawXmlAttributeValue | out=XmlEscapedAttributeValue | does_not=own_decision
 */
export function escapeXmlAttr(text: string): string {
  return escapeXmlText(text).replace(/"/g, '&quot;')
}

/** Text contains complex-script characters (Arabic/Hebrew/Syriac/Thaana/NKo/Indic/Thai), i.e. the w:*Cs run properties apply */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-347
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=RawXmlTextContent | out=ComplexScriptDetectionBoolean | does_not=own_decision
 */
export function textHasComplexScript(text: string): boolean {
  return /[\u0590-\u05FF\u0600-\u077F\u0780-\u07FF\u08A0-\u08FF\u0900-\u0DFF\u0E00-\u0E7F\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(
    text,
  )
}

export interface PPrChild {
  name: string
  xml: string
}

/** top-level child elements of an XML fragment (depth-aware, attrs kept) */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-348
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=PPrXmlFragment | out=PPrChildElementList | does_not=own_decision
 */
export function splitXmlChildren(xml: string): PPrChild[] {
  const out: PPrChild[] = []
  const tagRe = /<(\/?)([A-Za-z0-9:._-]+)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g
  let depth = 0
  let start = -1
  let name = ''
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(xml)) !== null) {
    const closing = match[1] === '/'
    const selfClosing = match[3].endsWith('/')
    if (closing) {
      depth--
      if (depth === 0) out.push({ name, xml: xml.slice(start, match.index + match[0].length) })
    } else if (selfClosing) {
      if (depth === 0) out.push({ name: match[2], xml: match[0] })
    } else {
      if (depth === 0) {
        start = match.index
        name = match[2]
      }
      depth++
    }
  }
  return out
}
