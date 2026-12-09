import {
  createDocxDraft,
  createPptxDraft,
  createXlsxDraft,
  isNativeDocxPreview,
  isNativePptxPreview,
  isNativeXlsxPreview,
} from "./docService";
import { openDocument } from "./edService";
import { loadDocs } from "./wsService";
import { edStore } from "../store/edStore";
import { handoffSheetViewState } from "../store/sheetNavStore";
import { tabsStore } from "../store/tabsStore";
import { wsStore } from "../store/wsStore";

/**
 * 原生 DOCX 的编辑副本入口（ED-X-D-01 §13）。
 * 创建或打开同目录 `*.draft.docx`，原始 `.docx` 永不被改写；打开失败由调用方呈现。
 * 预览工具栏、文件树、标签页共用同一路径，避免三套逻辑漂移。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-ED-ED-EDIT-355
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=NativeDocxRelPath | out=DraftOpenResult | does_not=bypass_conflict_policy
 */
export async function openNativeDocxDraft(relPath: string): Promise<{ draftPath: string; alreadyExisted: boolean }> {
  const draftPath = nativeDocxDraftPath(relPath);
  const existingSession = edStore.getSnapshot().sessions[draftPath];
  // AG-TBL-06: 若内存已存在该草稿的无头或未落盘会话（尤其是 Agent 方案 B 派生的 baseline=null 无头会话），
  // 严禁先调用 createDocxDraft 把未编辑原件落盘成 *.draft.docx，否则会导致“磁盘已存在但 baseline=null”
  // 触发 WS_EXISTS 保存阻断；直接打开标签并调用 openDocument 就地升级无头会话，保留全部修改并由用户保存时原子落盘。
  if (existingSession && existingSession.content !== null && (existingSession.isHeadless || existingSession.baseline === null)) {
    tabsStore.openDoc(draftPath);
    if (existingSession.isHeadless) {
      await openDocument(draftPath);
    }
    return { draftPath, alreadyExisted: existingSession.baseline !== null };
  }
  const { relPath: createdPath, alreadyExisted } = await createDocxDraft(relPath);
  if (!alreadyExisted || !wsStore.getSnapshot().docs.some((doc) => doc.relPath === createdPath)) {
    await loadDocs();
  }
  const hasSession = Boolean(edStore.getSnapshot().sessions[createdPath]);
  tabsStore.openDoc(createdPath);
  if (!hasSession) {
    await openDocument(createdPath);
  }
  return { draftPath: createdPath, alreadyExisted };
}

/** 原生 DOCX 同目录草稿路径（用于入口文案；不发起 IO）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-240
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NativeDocxRelPath | out=DraftDocxPath | does_not=own_decision
 */
export function nativeDocxDraftPath(relPath: string): string {
  return `${relPath.replace(/\.docx$/i, "")}.draft.docx`;
}

/**
 * 原生 PPTX 的编辑副本入口（TERM-DOC-006 / BPptx 双轨隔离）。
 * 创建或打开同目录 `*.draft.pptx`，原始 `.pptx` 永不被改写；标签打开后由 `PptxEditor` 宿主接管加载。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-ED-ED-EDIT-356
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=NativePptxRelPath | out=DraftOpenResult | does_not=bypass_conflict_policy
 */
export async function openNativePptxDraft(relPath: string): Promise<{ draftPath: string; alreadyExisted: boolean }> {
  const { relPath: draftPath, alreadyExisted } = await createPptxDraft(relPath);
  if (!alreadyExisted || !wsStore.getSnapshot().docs.some((doc) => doc.relPath === draftPath)) {
    await loadDocs();
  }
  tabsStore.openDoc(draftPath);
  return { draftPath, alreadyExisted };
}

/** 原生 PPTX 同目录 BPptx 草稿路径（用于入口文案；不发起 IO）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-241
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NativePptxRelPath | out=DraftPptxPath | does_not=own_decision
 */
export function nativePptxDraftPath(relPath: string): string {
  return `${relPath.replace(/\.pptx$/i, "")}.draft.pptx`;
}

/**
 * 原生 XLSX 的编辑副本入口（TERM-DOC-007 / BXlsx 双轨隔离）。
 * 创建或打开同目录 `*.draft.xlsx`，原始 `.xlsx` 永不被改写；标签打开后由 `SheetEditor` 宿主接管加载。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-ED-ED-EDIT-357
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=NativeXlsxRelPath | out=DraftOpenResult | does_not=bypass_conflict_policy
 */
export async function openNativeXlsxDraft(relPath: string): Promise<{ draftPath: string; alreadyExisted: boolean }> {
  const { relPath: draftPath, alreadyExisted } = await createXlsxDraft(relPath);
  if (!alreadyExisted || !wsStore.getSnapshot().docs.some((doc) => doc.relPath === draftPath)) {
    await loadDocs();
  }
  // WP-2.1：将只读预览当前的 Sheet、滚动位、缩放与焦点格无缝交接给目标编辑草稿
  handoffSheetViewState(relPath, draftPath);
  tabsStore.openDoc(draftPath);
  return { draftPath, alreadyExisted };
}

/** 原生 XLSX 同目录 BXlsx 草稿路径（用于入口文案；不发起 IO）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-242
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NativeXlsxRelPath | out=DraftXlsxPath | does_not=own_decision
 */
export function nativeXlsxDraftPath(relPath: string): string {
  return `${relPath.replace(/\.xlsx$/i, "")}.draft.xlsx`;
}

/** 单一真源：判断路径是否为可派生编辑草稿的原生 OOXML 预览文件（.docx / .pptx / .xlsx）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-244
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentRelPath | out=NativeDraftableBoolean | does_not=own_decision
 */
export function isNativeDraftablePreview(relPath: string): boolean {
  return isNativeDocxPreview(relPath) || isNativePptxPreview(relPath) || isNativeXlsxPreview(relPath);
}

/** 单一真源：计算原生 OOXML 预览文件对应的同目录编辑草稿路径（BDocx / BPptx / BXlsx）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-243
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NativeRelPath | out=DraftPath | does_not=own_decision
 */
export function nativeDraftPath(relPath: string): string {
  if (/\.pptx$/i.test(relPath)) return nativePptxDraftPath(relPath);
  if (/\.xlsx$/i.test(relPath)) return nativeXlsxDraftPath(relPath);
  return nativeDocxDraftPath(relPath);
}

/** 单一真源：为原生 .docx / .pptx / .xlsx 创建或打开同目录编辑草稿，消除工具栏/文件树/标签栏多处分叉。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-ED-ED-EDIT-358
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=NativeRelPath | out=DraftOpenResult | does_not=bypass_conflict_policy
 */
export async function openNativeDraft(relPath: string): Promise<{ draftPath: string; alreadyExisted: boolean }> {
  if (isNativePptxPreview(relPath)) return openNativePptxDraft(relPath);
  if (isNativeXlsxPreview(relPath)) return openNativeXlsxDraft(relPath);
  return openNativeDocxDraft(relPath);
}
