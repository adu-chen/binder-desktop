import type { NoteInfo, NoteRun } from './types'

/**
 * Footnotes / endnotes part handling (word/footnotes.xml, word/endnotes.xml).
 *
 * Both parts share one schema: a list of w:footnote / w:endnote elements.
 * Entries carrying a w:type attribute (separator, continuationSeparator, ...)
 * are structural and must be preserved; only typeless entries are real notes.
 */

export type NoteKind = 'footnote' | 'endnote'

const ENTRY: Record<NoteKind, string> = { footnote: 'w:footnote', endnote: 'w:endnote' }

export const NOTE_PART_PATH: Record<NoteKind, string> = {
  footnote: 'word/footnotes.xml',
  endnote: 'word/endnotes.xml',
}

export const NOTE_REL_TYPE: Record<NoteKind, string> = {
  footnote: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes',
  endnote: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes',
}

export const NOTE_CONTENT_TYPE: Record<NoteKind, string> = {
  footnote: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
  endnote: 'application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml',
}

/**
 * The note's self-reference mark run (`<w:footnoteRef/>` / `<w:endnoteRef/>`).
 * Tolerates the spaced self-closing form (`<w:footnoteRef />`, .NET XmlWriter /
 * Open XML SDK output) and the open/close pair; the exact `<w:footnoteRef/>`
 * match hid every note number in such documents.
 */
const NOTE_REF_MARK_RE = /<w:(?:footnote|endnote)Ref\b\s*\/?>/

/** real notes (separator entries excluded), in file order */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-514
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=NotesXmlFragmentAndKind | out=NoteInfoList | does_not=own_decision
 */
export function parseNotesXml(xml: string, kind: NoteKind): NoteInfo[] {
  return noteEntriesOf(xml, kind).map(({ id, text, xml: entryXml }) => {
    const richParas = noteRichParas(entryXml)
    const hasFormat = richParas.some((paras) =>
      paras.some(
        (r) =>
          r.bold ||
          r.italic ||
          r.underline ||
          r.strike ||
          r.color ||
          r.sizeHalfPoints ||
          r.caps ||
          r.fontAscii,
      ),
    )
    const styleId = /<w:pStyle w:val="([^"]+)"/.exec(entryXml)?.[1]
    const spacing = noteDirectSpacing(entryXml)
    // Word draws the entry number only where a self-reference mark run exists
    // (empty-body notes keep their line but show no numeral — Word probe 2026-09-01)
    const noRefMark = !NOTE_REF_MARK_RE.test(entryXml)
    return {
      id,
      text,
      ...(hasFormat ? { richParas } : {}),
      ...(styleId ? { styleId } : {}),
      ...(spacing ? { spacing } : {}),
      ...(noRefMark ? { noRefMark: true as const } : {}),
    }
  })
}

/** direct w:spacing attrs of the first note paragraph (they override the style chain) */
function noteDirectSpacing(entryXml: string): NoteInfo['spacing'] {
  const pPr = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(entryXml)?.[0]
  const sp = pPr && /<w:spacing [^>]*\/>/.exec(pPr)?.[0]
  if (!sp) return undefined
  const num = (attr: string): number | undefined => {
    const v = new RegExp(`w:${attr}="(-?\\d+)"`).exec(sp)?.[1]
    return v === undefined ? undefined : parseInt(v, 10)
  }
  const rule = /w:lineRule="(auto|atLeast|exact)"/.exec(sp)?.[1] as
    'auto' | 'atLeast' | 'exact' | undefined
  const before = num('before')
  const after = num('after')
  const line = num('line')
  if (before === undefined && after === undefined && line === undefined) return undefined
  return {
    ...(before !== undefined ? { beforeTwips: before } : {}),
    ...(after !== undefined ? { afterTwips: after } : {}),
    ...(line !== undefined ? { lineRawTwips: line, lineRule: rule ?? 'auto' } : {}),
  }
}

/** Display runs per paragraph (bold/italic/underline/strike, color, size); the footnote self-reference mark run is skipped */
function noteRichParas(entryXml: string): NoteRun[][] {
  const out: NoteRun[][] = []
  const pRe = /<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g
  let p: RegExpExecArray | null
  const flag = (rPr: string, tag: string) =>
    new RegExp(`<w:${tag}(?:\\s*/>|\\s(?![^>]*w:val="(?:0|false|none)")[^>]*/>)`).test(rPr)
  while ((p = pRe.exec(entryXml)) !== null) {
    const runs: NoteRun[] = []
    const rRe = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g
    let r: RegExpExecArray | null
    while ((r = rRe.exec(p[0])) !== null) {
      const inner = r[1]
      if (NOTE_REF_MARK_RE.test(inner)) continue
      const text = notePlainText(inner)
      if (!text) continue
      const rPr = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(inner)?.[0] ?? ''
      const run: NoteRun = { text }
      if (flag(rPr, 'b')) run.bold = true
      if (flag(rPr, 'i')) run.italic = true
      // w:u is not a boolean prop: underline needs an explicit non-"none" w:val
      const uVal = /<w:u\s[^>]*w:val="([^"]*)"/.exec(rPr)?.[1]
      if (uVal && uVal !== 'none') run.underline = true
      if (flag(rPr, 'strike')) run.strike = true
      const color = /<w:color [^>]*w:val="([0-9A-Fa-f]{6})"/.exec(rPr)?.[1]
      if (color) run.color = color.toUpperCase()
      const sz = /<w:sz [^>]*w:val="(\d+)"/.exec(rPr)?.[1]
      if (sz) run.sizeHalfPoints = parseInt(sz, 10)
      const rFonts = /<w:rFonts\b[^>]*>/.exec(rPr)?.[0]
      const fontAscii =
        rFonts && (/\bw:ascii="([^"]+)"/.exec(rFonts) ?? /\bw:hAnsi="([^"]+)"/.exec(rFonts))?.[1]
      if (fontAscii) run.fontAscii = fontAscii
      if (flag(rPr, 'caps')) run.caps = 'all'
      else if (flag(rPr, 'smallCaps')) run.caps = 'small'
      runs.push(run)
    }
    out.push(runs)
  }
  // Strip the first paragraph's leading space (spacer after the self-reference
  // mark); a spacer that was its own run empties out and is dropped entirely
  if (out[0]?.[0]) {
    out[0][0].text = out[0][0].text.replace(/^\s+/, '')
    if (out[0][0].text === '') out[0].shift()
  }
  return out
}

/** typeless (real) note entries with their exact XML slice + plain text */
function noteEntriesOf(
  xml: string,
  kind: NoteKind,
): Array<{ id: string; text: string; xml: string }> {
  const out: Array<{ id: string; text: string; xml: string }> = []
  const entry = ENTRY[kind]
  const re = new RegExp(`<${entry}(\\s[^>]*)?>([\\s\\S]*?)</${entry}>`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1] ?? ''
    if (/w:type="/.test(attrs)) continue // separator / continuation entries
    const id = /w:id="([^"]+)"/.exec(attrs)?.[1]
    if (!id) continue
    const paras: string[] = []
    const pRe = /<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g
    let p: RegExpExecArray | null
    while ((p = pRe.exec(m[2])) !== null) paras.push(notePlainText(p[0]))
    // the first paragraph starts with the self-reference mark + a spacer
    if (paras.length > 0) paras[0] = paras[0].replace(/^\s+/, '')
    out.push({ id, text: paras.join('\n'), xml: m[0] })
  }
  return out
}

function notePlainText(xml: string): string {
  const texts: string[] = []
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) texts.push(m[1])
  return texts
    .join('')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** next free numeric note id (separator ids -1/0 and existing notes considered) */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-513
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=NoteInfoList | out=NextNoteId | does_not=own_decision
 */
export function nextNoteId(notes: NoteInfo[]): string {
  let max = 0
  for (const note of notes) {
    const n = parseInt(note.id, 10)
    if (Number.isFinite(n)) max = Math.max(max, n)
  }
  return String(max + 1)
}
