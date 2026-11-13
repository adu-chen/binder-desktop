import { createDocxDraft } from "./docService";
import { openDocument } from "./edService";
import { loadDocs } from "./wsService";
import { edStore } from "../store/edStore";
import { tabsStore } from "../store/tabsStore";
import { wsStore } from "../store/wsStore";

/**
 * 原生 DOCX 的编辑副本入口（ED-X-D-01 §13）。
 * 创建或打开同目录 `*.draft.docx`，原始 `.docx` 永不被改写；打开失败由调用方呈现。
 * 预览工具栏、文件树、标签页共用同一路径，避免三套逻辑漂移。
 */
export async function openNativeDocxDraft(relPath: string): Promise<{ draftPath: string; alreadyExisted: boolean }> {
  const { relPath: draftPath, alreadyExisted } = await createDocxDraft(relPath);
  if (!alreadyExisted || !wsStore.getSnapshot().docs.some((doc) => doc.relPath === draftPath)) {
    await loadDocs();
  }
  const hasSession = Boolean(edStore.getSnapshot().sessions[draftPath]);
  tabsStore.openDoc(draftPath);
  if (!hasSession) {
    await openDocument(draftPath);
  }
  return { draftPath, alreadyExisted };
}

/** 原生 DOCX 同目录草稿路径（用于入口文案；不发起 IO）。 */
export function nativeDocxDraftPath(relPath: string): string {
  return `${relPath.replace(/\.docx$/i, "")}.draft.docx`;
}
