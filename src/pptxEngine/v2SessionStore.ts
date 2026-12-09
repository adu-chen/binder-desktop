import type { PptxPreviewDeck, Slide, SlideElement } from "../components/prv/pptxEngineBridge";
import type { TextElement } from "../components/prv/pptx-parser/types";
import { notifyExternalSessionChange } from "../services/edSessionAdapter";

export interface PptxV2SessionEntry {
  baseBytes: Uint8Array;
  baseline: number | string | null;
  previewDeck: PptxPreviewDeck;
  /** Rust DOC 唯一写入权威会话 ID（Route A · Phase 0 融合）。 */
  rustSessionId?: string | null;
  /** 按 `${slide.path}::${element.id}` 索引的文本外科覆写（兼容历史测试）。 */
  textOverrides: Record<string, string>;
  dirty: boolean;
  revision: number;
}

const sessions = new Map<string, PptxV2SessionEntry>();

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-264
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlidePathAndElementId | out=TextOverrideKey | does_not=own_decision
 */
export function pptxTextOverrideKey(slidePath: string, elementId: string): string {
  return `${slidePath}::${elementId}`;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-265
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TextElement | out=PlainTextContent | does_not=own_decision
 */
export function extractTextElementPlainText(el: TextElement): string {
  if (!el.text?.paragraphs?.length) return "";
  return el.text.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n");
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-120, BR-ED-DATA-003-DATA-ED-ED-EDIT-120
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * term_ref: TERM-DOC-006
 * boundary: in=relPathBasePptxBytesAndBaseline | out=inMemoryBPptxSessionState | does_not=write_disk_or_mutate_native_pptx
 */
export function setPptxV2BaseSession(
  relPath: string,
  baseBytes: Uint8Array,
  baseline: number | string | null,
  previewDeck: PptxPreviewDeck,
): PptxV2SessionEntry {
  const existing = sessions.get(relPath);
  const entry: PptxV2SessionEntry = {
    baseBytes,
    baseline,
    previewDeck,
    textOverrides: existing?.dirty ? { ...existing.textOverrides } : {},
    dirty: Boolean(existing?.dirty),
    revision: (existing?.revision ?? 0) + 1,
  };
  sessions.set(relPath, entry);
  notifyExternalSessionChange();
  return entry;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-377
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=PresentationRelPath | out=PptxV2SessionEntryOrNull | does_not=own_decision
 */
export function getPptxV2Session(relPath: string): PptxV2SessionEntry | null {
  return sessions.get(relPath) ?? null;
}

export function updatePptxElementTextOverride(
  relPath: string,
  slidePath: string,
  elementId: string,
  nextText: string,
): PptxV2SessionEntry | null {
  const entry = sessions.get(relPath);
  if (!entry) return null;
  const key = pptxTextOverrideKey(slidePath, elementId);
  entry.textOverrides = { ...entry.textOverrides, [key]: nextText };
  entry.dirty = true;
  entry.revision += 1;
  notifyExternalSessionChange();
  return entry;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-344
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndSavedBytes | out=PptxV2SessionEntry | does_not=dirty_disk_content
 */
export function commitPptxV2SavedBytes(
  relPath: string,
  nextBytes: Uint8Array,
  nextBaseline: number | string,
  nextPreviewDeck: PptxPreviewDeck,
): PptxV2SessionEntry {
  const existing = sessions.get(relPath);
  const entry: PptxV2SessionEntry = {
    baseBytes: nextBytes,
    baseline: nextBaseline,
    previewDeck: nextPreviewDeck,
    textOverrides: {},
    dirty: false,
    revision: (existing?.revision ?? 0) + 1,
  };
  sessions.set(relPath, entry);
  notifyExternalSessionChange();
  return entry;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-454
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=ClearedPptxSession | effect=memory | does_not=own_db_truth
 */
export function clearPptxV2Session(relPath: string): void {
  if (sessions.delete(relPath)) {
    notifyExternalSessionChange();
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-455
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=AllPptxSessionsCleared | effect=memory | does_not=own_db_truth
 */
export function clearAllPptxV2Sessions(): void {
  if (sessions.size > 0) {
    sessions.clear();
    notifyExternalSessionChange();
  }
}

/** 列出全部处于脏态（dirty=true）的 BPptx 会话路径（供 edSessionAdapter / saveAll / 脏态守卫复用）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-423
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=DirtyPptxPathList | does_not=own_decision
 */
export function listDirtyPptxV2Paths(): string[] {
  const out: string[] = [];
  for (const [relPath, entry] of sessions.entries()) {
    if (entry.dirty) out.push(relPath);
  }
  return out;
}

/** 列出全部已缓存的 BPptx 会话路径（含干净会话，供目录删除等前缀清理使用）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-424
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=PptxSessionPathList | does_not=own_decision
 */
export function listPptxV2SessionPaths(): string[] {
  return Array.from(sessions.keys());
}

/**
 * 将内存中的文本覆写投影到渲染用 `Slide` 副本（DisplayState 实时预览，不修改原 `Slide` 实例）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-456
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SlideAndTextOverrides | out=SlideWithAppliedOverrides | effect=memory | does_not=own_db_truth
 */
export function applyPptxTextOverridesToSlide(
  slide: Slide,
  textOverrides: Record<string, string>,
): Slide {
  let changed = false;
  const nextElements: SlideElement[] = slide.elements.map((el) => {
    if (el.type !== "text" && el.type !== "shape") return el;
    const key = pptxTextOverrideKey(slide.path, el.id);
    if (!(key in textOverrides)) return el;
    changed = true;
    const lines = textOverrides[key]!.split(/\r?\n/);
    const templatePara = el.text?.paragraphs?.[0];
    const templateRun = templatePara?.runs?.[0];
    const paragraphs = lines.map((line, idx) => {
      const basePara = el.text?.paragraphs?.[idx] ?? templatePara;
      const baseRun = basePara?.runs?.[0] ?? templateRun;
      return {
        ...(basePara ?? { runs: [] }),
        runs: [
          {
            ...(baseRun ?? {}),
            text: line,
          },
        ],
      };
    });
    return {
      ...el,
      dirty: true,
      text: {
        ...(el.text ?? { paragraphs: [] }),
        paragraphs,
      },
    };
  });
  return changed ? { ...slide, elements: nextElements } : slide;
}
