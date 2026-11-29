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
  isEditableXlsx?: boolean;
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
  /** 当前激活目录（「＋」新建落点）；目录行命中时加激活态标记（WS-NEW-BUTTON-01）。 */
  activeDir?: string;
  /** 目录行点击时同步设为激活区域。 */
  onActivateDir?: (path: string) => void;
  /** 可选受控折叠目录集（供 UiCommandRegistry 与 L1 UiSnapshot 精确同步）。 */
  collapsedFolders?: Set<string>;
  /** 可选目录展开/折叠回调。 */
  onToggleFolder?: (path: string, nextExpanded: boolean) => void;
  /** reveal 滚动完成后回调（用于消费一次性的 Agent reveal）。 */
  onRevealHandled?: (path: string) => void;
  /** Agent reveal 的递增序号：同一路径再次 reveal 时也强制重新滚动。 */
  revealNonce?: number;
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
  activeDir,
  onActivateDir,
  collapsedFolders,
  onToggleFolder,
  onRevealHandled,
  revealNonce = 0,
}: FileTreeNodeProps) {
  const [localExpanded, setLocalExpanded] = useState(true);
  const expanded = collapsedFolders ? !collapsedFolders.has(node.path) : localExpanded;
  const indent = { paddingLeft: `${depth * 12 + 8}px` };

  // 活动标签切换时展开其所有祖先目录；用户之后仍可手动折叠。
  useEffect(() => {
    if (!revealPath) return;
    if (revealPath === node.path || revealPath.startsWith(`${node.path}/`)) {
      if (onToggleFolder) onToggleFolder(node.path, true);
      else setLocalExpanded(true);
    }
  }, [revealPath, node.path, onToggleFolder]);

  if (node.kind === "dir") {
    return (
      <div className="ftn-dir" data-tree-path={node.path}>
        <button
          className={`ftn-row ftn-dir-row${activeDir === node.path ? " ftn-dir-active" : ""}`}
          style={indent}
          onClick={() => {
            if (onToggleFolder) onToggleFolder(node.path, !expanded);
            else setLocalExpanded((v) => !v);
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
              activeDir={activeDir}
              onActivateDir={onActivateDir}
              collapsedFolders={collapsedFolders}
              onToggleFolder={onToggleFolder}
              onRevealHandled={onRevealHandled}
              revealNonce={revealNonce}
            />
          ))}
      </div>
    );
  }

  // 文件节点：只读预览是打开模式，不是禁用态；视觉用轻量 VIEW 标记，不降低文件名层级。
  // docx 成熟流程：原生 docx 点击 → 只读预览；编辑草稿入口统一在右键菜单（创建/打开编辑草稿）。
  //   BDocx（草稿/文件树新建/Agent 创建）点击 → 直接编辑（与 md 一致）。Excel/PPT/CSV/媒体/图片恒只读预览。
  const dt = node.docType ?? "";
  const lowerName = node.name.toLowerCase();
  const isDocx = dt === "docx";
  const isEditableDocx = isDocx && (node.isBDocx || lowerName.endsWith(".draft.docx"));
  const isEditablePptx = dt === "pptx" && lowerName.endsWith(".draft.pptx");
  const isEditableXlsx = dt === "xlsx" && (Boolean(node.isEditableXlsx) || lowerName.endsWith(".draft.xlsx"));
  const nativeDocx = isDocx && !isEditableDocx;
  const officePreview = (PREVIEW_ONLY.has(dt) && !isEditablePptx && !isEditableXlsx) || nativeDocx;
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
      onRevealHandled?.(node.path);
    });
    return () => cancelAnimationFrame(frame);
  }, [revealPath, node.path, revealNonce, onRevealHandled]);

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
      {nodeState === "dirty_open" && <span className="ftn-dot" aria-label="未保存" />}
      {nodeState === "pending_diff" && badge != null && <span className="ftn-badge">{badge}</span>}
    </button>
  );
}
