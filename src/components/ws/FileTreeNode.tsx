import { useEffect, useRef, useState } from "react";
import { startReferenceDrag } from "../../services/referenceDrag";
import { makeDocReference } from "../../services/referencePayload";

/**
 * 文件树单节点（A-SYS-C-T-02 §3 Side Panel WS · 参考稿 §6.4）。
 * FileNodeState 是会话状态：normal · open（锈红左条）· dirty_open（红点）· pending_diff（数字 badge）。
 * 只读预览不是禁用态，而是打开模式标记；它可与 open 等状态叠加。
 */

export type FileNodeState =
  | "normal"
  | "open"
  | "dirty_open"
  | "pending_diff";

export interface TreeNode {
  name: string;
  path: string; // rel_path（文件）或目录相对路径
  kind: "dir" | "file";
  docType?: string;
  isBDocx?: boolean;
  children?: TreeNode[];
}

/** 仅预览不可编辑的类型（APC §1：Excel/PPT 仅预览；旧版二进制 .doc/.ppt 声明不支持内置编辑并走预览提示；
 *  2026-07-03 #1 补 csv/tsv——表格式只读预览，修复 csv 误入编辑态；
 *  2026-08-22 补 pdf——原生 PDF 是二进制，点击走 PRV 只读预览，杜绝 WS_NOT_UTF8 误当文本打开）。
 *  点击 → PRV 预览（xlsx/csv/tsv 走 TablePreview，docx/pptx 走前端原生预览，doc/ppt 走不支持提示；pdf 原生直出 asset）。
 *  导出供 FileTree 新建后按类型分流（WS-NEW-BUTTON-01，单一来源）。 */
export const PREVIEW_ONLY = new Set(["xlsx", "xls", "pptx", "ppt", "doc", "csv", "tsv", "pdf"]);

/** 音视频/图片类型（asset 协议预览）；可点击预览。 */
const MEDIA_TYPES = new Set([
  "mp4", "webm", "mov", "m4v", "ogv", "mp3", "wav", "ogg", "m4a", "flac", "aac",
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico",
]);

/** 文件类型 mono 字形（参考稿 §10：用 mono 字符，实现期可换图标库）。 */
function typeGlyph(docType?: string): string {
  switch (docType) {
    case "md":
    case "markdown":
      return "M↓";
    case "txt":
      return "TXT";
    case "docx":
      return "DOC";
    case "xlsx":
    case "xls":
      return "XLS";
    case "csv":
    case "tsv":
      return "CSV";
    case "pptx":
    case "ppt":
      return "PPT";
    case "pdf":
      return "PDF";
    case "html":
      return "<>";
    default:
      return "·";
  }
}

interface FileTreeNodeProps {
  node: TreeNode;
  depth: number;
  openPath: string | null;
  /** 当前活动标签路径：展开祖先并滚动到可见范围；搜索态为 null。 */
  revealPath?: string | null;
  onOpenFile: (path: string) => void;
  /** 后续 PI 注入的动态状态覆盖（dirty_open/pending_diff），按 path 查。 */
  stateOverride?: Record<string, FileNodeState>;
  /** 后续 PI 注入的待裁决计数，按 path 查（pending_diff badge）。 */
  pendingCount?: Record<string, number>;
  /** 右键节点（文件：重命名/导出/删除/复制路径；目录：在此新建文件。PI-FE-13 迁移，CTX-MENU-01）。 */
  onContextMenu?: (path: string, x: number, y: number, kind: "dir" | "file") => void;
  /** 预览类型（docx/Excel/PPT/媒体/图片）点击 → 只读预览（PI-FE-22/23/24）。 */
  onPreviewFile?: (path: string) => void;
  /** 原生 docx「创建编辑草稿 / 打开编辑草稿」按钮（2026-08-04）：跳过预览直接创建或打开既有草稿。 */
  onEditDocx?: (path: string) => void;
  /** 工作区中已存在的 `*.draft.docx` 相对路径集合，用于区分「创建编辑草稿 / 打开编辑草稿」文案。 */
  draftPaths?: ReadonlySet<string>;
  /** 当前激活目录（「＋」新建落点）；目录行命中时加激活态标记（WS-NEW-BUTTON-01）。 */
  activeDir?: string;
  /** 目录行点击时同步设为激活区域。 */
  onActivateDir?: (path: string) => void;
}

export function FileTreeNode({
  node,
  depth,
  openPath,
  revealPath,
  onOpenFile,
  stateOverride,
  pendingCount,
  onContextMenu,
  onPreviewFile,
  onEditDocx,
  draftPaths,
  activeDir,
  onActivateDir,
}: FileTreeNodeProps) {
  const [expanded, setExpanded] = useState(true);
  const indent = { paddingLeft: `${depth * 12 + 8}px` };

  // 活动标签切换时展开其所有祖先目录；用户之后仍可手动折叠。
  useEffect(() => {
    if (!revealPath) return;
    if (revealPath === node.path || revealPath.startsWith(`${node.path}/`)) {
      setExpanded(true);
    }
  }, [revealPath, node.path]);

  if (node.kind === "dir") {
    return (
      <div className="ftn-dir">
        <button
          className={`ftn-row ftn-dir-row${activeDir === node.path ? " ftn-dir-active" : ""}`}
          style={indent}
          onClick={() => {
            setExpanded((v) => !v);
            onActivateDir?.(node.path);
          }}
          onContextMenu={(e) => {
            if (!onContextMenu) return;
            e.preventDefault();
            onContextMenu(node.path, e.clientX, e.clientY, "dir");
          }}
        >
          <span className="ftn-caret">{expanded ? "▾" : "▸"}</span>
          <span className="ftn-name">{node.name}</span>
        </button>
        {expanded &&
          node.children?.map((c) => (
            <FileTreeNode
              key={c.path}
              node={c}
              depth={depth + 1}
              openPath={openPath}
              revealPath={revealPath}
              onOpenFile={onOpenFile}
              stateOverride={stateOverride}
              pendingCount={pendingCount}
              onContextMenu={onContextMenu}
              onPreviewFile={onPreviewFile}
              onEditDocx={onEditDocx}
              draftPaths={draftPaths}
              activeDir={activeDir}
              onActivateDir={onActivateDir}
            />
          ))}
      </div>
    );
  }

  // 文件节点：只读预览是打开模式，不是禁用态；视觉用轻量 VIEW 标记，不降低文件名层级。
  // docx 成熟流程：原生 docx 点击 → 只读预览（经"创建编辑草稿 / 打开编辑草稿"进编辑）；BDocx（草稿/文件树新建/Agent 创建）
  //   点击 → 直接编辑（与 md 一致）。Excel/PPT/CSV/媒体/图片恒只读预览。
  const dt = node.docType ?? "";
  const isDocx = dt === "docx";
  const isEditableDocx = isDocx && (node.isBDocx || node.name.toLowerCase().endsWith(".draft.docx"));
  const nativeDocx = isDocx && !isEditableDocx;
  const hasDraft = nativeDocx && Boolean(draftPaths?.has(`${node.path.replace(/\.docx$/i, "")}.draft.docx`));
  const draftActionLabel = hasDraft ? "打开编辑草稿" : "创建编辑草稿";
  const officePreview = PREVIEW_ONLY.has(dt) || nativeDocx;
  const mediaPreview = MEDIA_TYPES.has(dt);
  const previewable = officePreview || mediaPreview;
  const overridden = stateOverride?.[node.path];
  const isOpen = openPath === node.path;
  const nodeState: FileNodeState = overridden ?? (isOpen ? "open" : "normal");
  const badge = pendingCount?.[node.path];
  const rowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!revealPath || revealPath !== node.path) return;
    const row = rowRef.current;
    if (!row) return;
    const frame = requestAnimationFrame(() => {
      if (typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "center", inline: "nearest" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [revealPath, node.path]);

  return (
    <button
      ref={rowRef}
      data-ftn-path={node.path}
      className={`ftn-row ftn-file ftn-${nodeState}${previewable ? " ftn-preview_only" : ""}`}
      style={indent}
      draggable
      onDragStart={(e) => startReferenceDrag(e.dataTransfer, makeDocReference(node.path))}
      onClick={() => (previewable ? onPreviewFile?.(node.path) : onOpenFile(node.path))}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        onContextMenu(node.path, e.clientX, e.clientY, "file");
      }}
      title={previewable ? `${node.path}（只读预览）` : node.path}
    >
      <span className="ftn-type">{typeGlyph(node.docType)}</span>
      <span className="ftn-name">{node.name}</span>
      {previewable && (
        <span className="ftn-mode" aria-label="只读预览">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </span>
      )}
      {/* 原生 docx 编辑按钮（2026-08-04）：跳过预览直达草稿编辑；草稿已存在由容器层打开既有草稿。
          行本身是 button，嵌套 button 非法 → 用 span[role=button]，点击阻止冒泡避免触发行的预览打开。 */}
      {nativeDocx && onEditDocx && (
        <span
          className="ftn-mode ftn-mode-edit"
          role="button"
          tabIndex={0}
          aria-label={draftActionLabel}
          title={draftActionLabel}
          onClick={(e) => {
            e.stopPropagation();
            onEditDocx(node.path);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onEditDocx(node.path);
            }
          }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
          </svg>
        </span>
      )}
      {nodeState === "dirty_open" && <span className="ftn-dot" aria-label="未保存" />}
      {nodeState === "pending_diff" && badge != null && <span className="ftn-badge">{badge}</span>}
    </button>
  );
}
