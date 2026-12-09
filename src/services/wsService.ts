import { emitBinderEvent } from "./binderEvents";
import { callCommand as callIpcCommand } from "./ipcClient";
import { wsStore, type DocRefView } from "../store/wsStore";

/**
 * WS 模块 Service 层（X-SEQ-002）：文件树等 WS command 经此触达后端。
 * 经统一 ipcClient → dispatch 信封（A-SYS-I-P-02）调用，result/error 互斥（BR-SYS-OBS-002）。
 */

interface FsEntryDto {
  rel_path: string;
  doc_type: string;
  is_dir: boolean;
  is_bdocx?: boolean;
  is_editable_xlsx?: boolean;
  is_editable_pptx?: boolean;
}

function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  return callIpcCommand<T>(command, params, "ws");
}

export interface DocReadDto {
  content: string;
  baseline: number | string;
}

/** 读文档内容 + 加载基线（ws.read_doc，守界后端执行）。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-QUERY-WS-WS-FS-007
 * type:     QUERY
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=DocumentRef | out=DocContent | does_not=own_db_truth
 */
export async function readDoc(relPath: string): Promise<DocReadDto> {
  return callCommand<DocReadDto>("ws.read_doc", { relPath });
}

/**
 * 原子保存（ws.save_doc）。返回内容哈希。
 * baseline 是读取时点的磁盘内容哈希；override 必须来自用户显式覆盖确认。
 */
/**
 * @GOV
 * codes:    BR-WS-PERSIST-001-API-WS-WS-SAVE-306
 * type:     API
 * chain:    WS-SAVE
 * rules:    BR-WS-PERSIST-001
 * boundary: in=DocumentRefAndContent | out=SavedDocResult | does_not=own_db_truth
 */
export async function saveDoc(
  relPath: string,
  content: string,
  baseline: number | string | null,
  override = false,
): Promise<number | string> {
  const res = await callCommand<{ baseline: number | string }>("ws.save_doc", {
    relPath,
    content,
    baseline,
    override,
  });
  return res.baseline;
}

function notifyTimelineChanged(path?: string): void {
  emitBinderEvent("binder:timeline-changed", { path });
}

/** 新建文档（ws.create_doc，守界，已存在拒绝 WS_EXISTS）。回新文件 rel_path。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-API-WS-WS-FS-307
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=WorkspaceRefAndPath | out=CreatedDocRef | does_not=own_db_truth
 */
export async function createDoc(relPath: string, content = ""): Promise<string> {
  const r = await callCommand<{ rel_path: string }>("ws.create_doc", { relPath, content });
  notifyTimelineChanged(r.rel_path);
  return r.rel_path;
}

/** 新建目录（ws.create_folder，守界；目标已为目录则幂等成功，目标为文件拒绝）。回 rel_path。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-API-WS-WS-FS-308
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=WorkspaceRefAndPath | out=CreatedFolderRef | does_not=own_db_truth
 */
export async function createFolder(relPath: string): Promise<string> {
  const r = await callCommand<{ rel_path: string }>("ws.create_folder", { relPath });
  notifyTimelineChanged(r.rel_path);
  return r.rel_path;
}

/** 重命名/移动文档（ws.rename_doc，守界，目标已存在拒绝）。回新 rel_path。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-API-WS-WS-FS-309
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=DocumentRefAndName | out=RenamedDocRef | does_not=own_db_truth
 */
export async function renameDoc(relPath: string, newRelPath: string): Promise<string> {
  const r = await callCommand<{ rel_path: string }>("ws.rename_doc", { relPath, newRelPath });
  notifyTimelineChanged(r.rel_path);
  return r.rel_path;
}

/** 删除文档（ws.delete_doc，守界，不存在拒绝）。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-API-WS-WS-FS-310
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=DocumentRef | out=DeletedDocResult | does_not=own_db_truth
 */
export async function deleteDoc(relPath: string): Promise<void> {
  await callCommand("ws.delete_doc", { relPath });
  notifyTimelineChanged(relPath);
}

/** 删除目录（ws.delete_folder，守界，两级语义）：mode=empty 仅删空目录（非空拒 WS_NOT_EMPTY），
 *  mode=recursive 递归删除；不存在/目标为文件拒绝。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-API-WS-WS-FS-311
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=FolderRef | out=DeletedFolderResult | does_not=own_db_truth
 */
export async function deleteFolder(relPath: string, mode: "empty" | "recursive"): Promise<void> {
  await callCommand("ws.delete_folder", { relPath, mode });
  notifyTimelineChanged(relPath);
}

export interface SearchHitDto {
  rel_path: string;
  line: number;
  preview: string;
}

/** 全文搜索（ws.search，守界，命中封顶）；空查询回空。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-QUERY-WS-WS-FS-008
 * type:     QUERY
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=SearchQuery | out=DocSearchResultList | does_not=own_db_truth
 */
export async function searchDocs(query: string): Promise<SearchHitDto[]> {
  if (!query.trim()) return [];
  return callCommand<SearchHitDto[]>("ws.search", { query });
}

export interface TimelineEntryDto {
  entry_id: string;
  entry_kind: "document" | "workspace_operation";
  source_kind?: "save" | "apply" | "restore";
  action_label?: string;
  status_label?: string;
  affected_count?: number;
  target: { rel_path: string; doc_type: string };
  version_seq: number;
  label: string | null;
  created_at: number;
  recoverable?: boolean;
}

export interface TimelineOperationDetailDto {
  action_label: string;
  status_label: string;
  summary: string;
  restore_kind: string;
  before_paths: string[];
  after_paths: string[];
  affected_count: number;
  receipt_count: number;
  compensation_count: number;
  recoverable: boolean;
}

export interface TimelinePreviewDto {
  content: string;
  entry_kind?: "document" | "workspace_operation";
  byte_len?: number;
  version_seq?: number | null;
  operation_detail?: TimelineOperationDetailDto;
}

/** 列文档/工作区时间轴节点（ws.list_timeline，BR-WS-DATA-002 / BR-WS-DATA-003）。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-002-QUERY-WS-WS-TIMELINE-009
 * type:     QUERY
 * chain:    WS-TIMELINE
 * rules:    BR-WS-DATA-002
 * boundary: in=DocumentRef | out=TimelineEntryList | does_not=own_db_truth
 */
export async function listTimeline(
  relPath?: string | null,
  opts?: { entryKind?: "all" | "document" | "workspace_operation" },
): Promise<TimelineEntryDto[]> {
  const params: Record<string, unknown> = {};
  if (relPath) params.relPath = relPath;
  if (opts?.entryKind && opts.entryKind !== "all") params.entryKind = opts.entryKind;
  return callCommand<TimelineEntryDto[]>("ws.list_timeline", params);
}

/** 预览节点版本内容与结构化详情（ws.preview_node，SM-WS-03 Previewing）。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-QUERY-WS-WS-FS-010
 * type:     QUERY
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=DocumentRef | out=NodePreviewDetail | does_not=own_db_truth
 */
export async function previewNodeDetail(entryId: string): Promise<TimelinePreviewDto> {
  return callCommand<TimelinePreviewDto>("ws.preview_node", { entryId });
}

/** 预览节点版本内容文本（兼容旧调用方）。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-QUERY-WS-WS-FS-011
 * type:     QUERY
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=DocumentRef | out=NodePreview | does_not=own_db_truth
 */
export async function previewNode(entryId: string): Promise<string> {
  const r = await previewNodeDetail(entryId);
  return r.content;
}

export interface RestoreNodeResultDto {
  restored?: boolean;
  entry_kind?: "document" | "workspace_operation";
  entry_id?: string;
  operation_id?: string;
  final_status?: string;
  before_paths?: string[];
  restored_paths?: string[];
}

/** 还原到节点版本或恢复资源操作（ws.restore_node，WS 自主受控执行，BR-WS-STATE-002 / BR-WS-STATE-009）。 */
/**
 * @GOV
 * codes:    BR-WS-STATE-002-API-WS-WS-TIMELINE-312
 * type:     API
 * chain:    WS-TIMELINE
 * rules:    BR-WS-STATE-002
 * boundary: in=DocumentRefAndTimelineEntry | out=RestoredNodeResult | does_not=own_db_truth
 */
export async function restoreNode(entryId: string): Promise<RestoreNodeResultDto> {
  return callCommand<RestoreNodeResultDto>("ws.restore_node", { entryId });
}

/** 拉取当前活动 workspace 文件列表（裸调用，不投影）；供 loadDocs 与启动探测复用。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-QUERY-WS-WS-FS-012
 * type:     QUERY
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=WorkspaceRef | out=FetchedDocList | does_not=own_db_truth
 */
export async function fetchDocs(): Promise<DocRefView[]> {
  const entries = await callCommand<FsEntryDto[]>("ws.list_docs", {});
  return entries.map((e) => ({
    relPath: e.rel_path,
    docType: e.doc_type,
    isDir: e.is_dir,
    isBDocx: Boolean(e.is_bdocx),
    isEditableXlsx: Boolean(e.is_editable_xlsx),
    isEditablePptx: Boolean(e.is_editable_pptx),
  }));
}

/** 加载当前活动 workspace 的文件列表（投影 loading → ready/error）。 */
/**
 * @GOV
 * codes:    BR-WS-DATA-001-QUERY-WS-WS-FS-013
 * type:     QUERY
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=WorkspaceRef | out=LoadedDocList | does_not=own_db_truth
 */
export async function loadDocs(): Promise<void> {
  wsStore._projectLoading();
  try {
    wsStore._projectDocs(await fetchDocs());
  } catch (e) {
    const err = e as { code?: string; message?: string };
    wsStore._projectError(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
  }
}
