import { invoke } from "@tauri-apps/api/core";

interface CommandResponse<T> {
  correlation_id: string;
  result?: T;
  error?: { code: string; message: string; retriable: boolean; reauth_required: boolean };
}

let seq = 0;
async function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  const request = { command, correlation_id: `ws-book-${Date.now()}-${(seq += 1)}`, params };
  const response = await invoke<CommandResponse<T>>("dispatch", { request });
  if (response.error) throw response.error;
  if (response.result === undefined) {
    throw { code: "IPC_EMPTY_RESULT", message: `${command} 无返回`, retriable: false, reauth_required: false };
  }
  return response.result;
}

/**
 * 书籍清单（WS-BOOK-MANIFEST-01 · BR-WS-DATA-005）。
 * `.binder/book.json` 由 WS 校验与原子写入；清单不是文档，不进入编辑会话/时间轴。
 */
export interface BookManifest {
  schemaVersion: 1;
  title: string;
  author: string;
  language: string;
  cover: string | null;
  chapters: string[];
}

/**
 * @GOV
 * codes:    BR-WS-DATA-005-API-WS-WS-FS-025
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-DATA-005
 * boundary: in=None | out=BookManifestOrNull(validatedByBackend) | effect=IPC-[ws.book_read]
 */
/** 读取书籍清单；不存在返回 null（损坏/非法由后端回统一错误）。 */
export async function readBookManifest(): Promise<BookManifest | null> {
  const res = await callCommand<{ manifest: BookManifest | null }>("ws.book_read", {});
  return res.manifest ?? null;
}

/**
 * @GOV
 * codes:    BR-WS-DATA-005-API-WS-WS-FS-026
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-DATA-005
 * boundary: in=BookManifest | out=PersistedManifestAck | effect=IPC-[ws.book_save]
 */
/** 校验并原子保存书籍清单（后端校验章节存在性/扩展名/封面类型）。 */
export async function saveBookManifest(manifest: BookManifest): Promise<void> {
  await callCommand("ws.book_save", { manifest });
}
